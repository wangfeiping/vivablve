// 鱼群场景里的座头鲸：加载带骨骼的座头鲸，在鱼群周围游弋，定时冲向鱼群（猛冲进食）。
//
// 约定：1 单位 = 1 米，海面 y = 0；模型头朝 +Z，+X 为鲸鱼左侧，Y 向上（与 whale.html 相同）。
// 用法：
//   const whale = new WhalePredator();
//   await whale.load('./models/humpback-whale-rigged.glb');
//   scene.add(whale.object);
//   每帧：whale.update(dt, school.centroid);
//         school.setPredators(whale.points);   // 身体上 7 个点（头 → 尾鳍）+ 每侧胸鳍 3 个点，带半径和速度
//   whale.lunge()  立刻冲向鱼群
//
// 游动动作沿用 whale.html 的做法（简化版）：先把静止姿势里上翘的尾巴放直，
// 再让波从头传向尾上下摆尾；转弯时尾部向弯道外侧偏、身体向内侧倾斜。
// 只是一个能动的捕食者，不含 whale.html 的 10 分钟航线和跃身。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const AX_X = new THREE.Vector3(1, 0, 0), AX_Y = new THREE.Vector3(0, 1, 0), AX_Z = new THREE.Vector3(0, 0, 1);
const smooth = (x, a, b) => THREE.MathUtils.smoothstep(x, a, b);
// 身体上用来让鱼避让的点（骨骼名，沿骨骼取的位置 0 = 骨头起点、1 = 骨尾）
const SAMPLE_BONES = [['skull', 0.85], ['skull', 0.3], ['T4', 0], ['L2', 0], ['Ca4', 0], ['Ca12', 0], ['Ca19', 0]];
// 胸鳍（约 4 米长）：鳍根、中段、鳍尖，半径固定
const FIN_SAMPLES = [['humerus', 1, 0.5], ['digit3_3', 1, 0.4], ['digit3_8', 1, 0.3]];

export class WhalePredator {
  constructor(opts = {}) {
    this.object = new THREE.Group();
    this.object.name = 'humpback-whale';
    this.cruiseSpeed = opts.cruiseSpeed ?? 2.0;         // m/s
    this.lungeSpeed = opts.lungeSpeed ?? 4.0;
    this.circleRadius = opts.circleRadius ?? 22;        // 平时绕鱼群游的半径（米）
    this.maxDepthTop = opts.maxDepthTop ?? -4;          // 身体中心不高于此深度（不露出水面）
    this.autoLunge = true;
    this.state = 'cruise';                              // 'cruise' | 'lunge' | 'pass'
    this.stateTime = 0;
    this.nextLunge = opts.firstLunge ?? 12;
    this.heading = new THREE.Vector3(1, 0, 0);
    this.position = new THREE.Vector3(-this.circleRadius, -6, 0);
    this.velocity = new THREE.Vector3();
    this.speed = this.cruiseSpeed;
    this.phase = 0;
    this.yawRate = 0;
    this.points = [];
  }

  async load(url, onProgress) {
    const gltf = await new GLTFLoader().loadAsync(url, onProgress);
    const model = gltf.scene;
    model.updateMatrixWorld(true);
    // 以身体包围盒中心为原点（转动中心）
    const box = new THREE.Box3();
    model.traverse((o) => { if (o.isSkinnedMesh) { o.geometry.computeBoundingBox(); box.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld)); } });
    const c = box.getCenter(new THREE.Vector3());
    model.position.sub(c);
    model.updateMatrixWorld(true);
    this.length = box.max.z - box.min.z;
    this.bones = []; this.byName = {};
    let mesh;
    model.traverse((o) => {
      if (o.isSkinnedMesh) { o.frustumCulled = false; mesh = o; }
      if (o.isBone && o.userData.group) {
        const u = o.userData;
        u.restQuat = o.quaternion.clone();
        u.restPos = o.position.clone();
        // 鲸鱼整体放在 this.object 里转动；这里记录的是相对模型的静止朝向，转动整体不影响
        u.parentRestWorldQuat = o.parent.getWorldQuaternion(new THREE.Quaternion());
        this.bones.push(o); this.byName[o.name] = o;
      }
    });
    this.spine = this.bones.filter((b) => ['cervical', 'thoracic', 'lumbar', 'caudal'].includes(b.userData.group));
    this._restTailCurl(model);
    this._maneuverSum = this.spine.reduce((a, b, i) => a + smooth(i / (this.spine.length - 1), 0.35, 0.8), 0);
    // 避让点：在静止姿势下取位置（挂在骨头上，跟着骨头动），半径取该处身体上下厚度的一半
    const pos = mesh.geometry.attributes.position, mw = mesh.matrixWorld, v = new THREE.Vector3();
    const verts = [];
    for (let i = 0; i < pos.count; i += 3) verts.push(v.fromBufferAttribute(pos, i).applyMatrix4(mw).clone());
    this._samples = [];
    for (const [name, f] of SAMPLE_BONES) {
      const b = this.byName[name];
      if (!b) continue;
      const h = b.getWorldPosition(new THREE.Vector3());
      const t = new THREE.Vector3(...b.userData.tail).add(model.position);   // 骨尾坐标是 glTF 模型空间，加上居中的偏移
      const p = h.clone().lerp(t, f);
      let lo = Infinity, hi = -Infinity, wx = 0;
      for (const q of verts) {
        if (Math.abs(q.z - p.z) > 0.4) continue;
        if (Math.abs(q.x) < 1.2) { lo = Math.min(lo, q.y); hi = Math.max(hi, q.y); }
        wx = Math.max(wx, Math.abs(q.x));
      }
      // 半径：身体上下厚度的一半；头部比身体高度宽，取宽、高中较大的一半（躯干两侧有胸鳍，量不准宽度，不取）
      let radius = isFinite(lo) ? Math.max(0.35, (hi - lo) / 2) : 1;
      if (name === 'skull') radius = Math.max(radius, wx);
      this._samples.push({ bone: b, local: b.worldToLocal(p.clone()), radius });
      this.points.push({ position: new THREE.Vector3(), velocity: this.velocity, radius });
    }
    for (const side of ['L', 'R']) {
      for (const [base, f, radius] of FIN_SAMPLES) {
        const b = this.byName[`${base}_${side}`];
        if (!b) continue;
        const h = b.getWorldPosition(new THREE.Vector3());
        const p = h.lerp(new THREE.Vector3(...b.userData.tail).add(model.position), f);
        this._samples.push({ bone: b, local: b.worldToLocal(p.clone()), radius });
        this.points.push({ position: new THREE.Vector3(), velocity: this.velocity, radius });
      }
    }
    this.object.add(model);
    this.model = model;
    this._place(0);
    return this;
  }

  lunge() { if (this.model) { this.state = 'lunge'; this.stateTime = 0; this._closest = Infinity; } }

  // 模型静止姿势里尾柄上翘 30–40°，游弋时先把每节尾椎放直（与 whale.html 的 restTailCurl 相同）
  _restTailCurl(model) {
    const sp = this.spine;
    const P = sp.map((b) => b.getWorldPosition(new THREE.Vector3()));
    const last = sp[sp.length - 1];
    P.push(new THREE.Vector3(...last.userData.tail).add(model.position));   // 骨尾坐标是 glTF 模型空间，加上居中的偏移
    const ang = (a, b) => Math.atan2(b.y - a.y, a.z - b.z);
    const i3 = sp.findIndex((b) => b.name === 'Ca3'), i14 = sp.findIndex((b) => b.name === 'T14');
    for (const b of sp) b.userData.straighten = 0;
    if (i3 < 0 || i14 < 0) return;
    let prev = ang(P[i14], P[i3]);
    for (let i = i3; i < sp.length; i++) {
      const a = ang(P[i], P[i + 1]);
      sp[i].userData.straighten = prev - a;
      prev = a;
    }
  }

  update(dt, target) {
    if (!this.model || dt <= 0) return;
    this.stateTime += dt;
    // ---- 想去的方向
    const want = new THREE.Vector3();
    let wantSpeed = this.cruiseSpeed, maxTurn = 0.22;   // rad/s：14 米长的鲸鱼转不快
    const head = this.points[0]?.position ?? this.position;
    if (this.state === 'cruise') {
      // 绕鱼群逆时针游：目标点取在当前方位角前方 0.6 rad 的圆周上
      const a = Math.atan2(this.position.z - target.z, this.position.x - target.x) + 0.6;
      want.set(target.x + this.circleRadius * Math.cos(a), target.y, target.z + this.circleRadius * Math.sin(a)).sub(this.position);
      if (this.autoLunge && (this.nextLunge -= dt) <= 0) this.lunge();
    } else if (this.state === 'lunge') {
      // 冲向鱼群：嘴（头部最前的点）对准鱼群中心
      want.copy(target).sub(head);
      wantSpeed = this.lungeSpeed; maxTurn = 0.5;
      // 嘴到过鱼群 4 米以内、现在又在远离，就算穿过了（冲了 40 秒还没到也放弃）
      const d = want.length();
      this._closest = Math.min(this._closest, d);
      if ((this._closest < 4 && d > this._closest + 1) || this.stateTime > 40) { this.state = 'pass'; this.stateTime = 0; }
    } else {
      // 穿过鱼群后保持方向游一段，再回到绕圈
      want.copy(this.heading);
      wantSpeed = (this.lungeSpeed + this.cruiseSpeed) / 2;
      if (this.stateTime > 5) { this.state = 'cruise'; this.stateTime = 0; this.nextLunge = 25 + Math.random() * 15; }
    }
    if (want.lengthSq() < 1e-6) want.copy(this.heading);
    want.normalize();
    // 俯仰限制在 ±25°；不能浮出水面
    const maxPitch = 25 * Math.PI / 180;
    if (this.position.y > this.maxDepthTop) want.y = Math.min(want.y, -0.2);
    want.y = THREE.MathUtils.clamp(want.y, -Math.sin(maxPitch), Math.sin(maxPitch));
    want.normalize();
    // ---- 限制转向角速度
    const prevYaw = Math.atan2(this.heading.x, this.heading.z);
    const ang = this.heading.angleTo(want);
    if (ang > 1e-5) {
      const f = Math.min(1, maxTurn * dt / ang);
      const q = new THREE.Quaternion().setFromUnitVectors(this.heading, want);
      this.heading.applyQuaternion(new THREE.Quaternion().slerp(q, f)).normalize();
    }
    const yaw = Math.atan2(this.heading.x, this.heading.z);
    let dy = yaw - prevYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.yawRate += (dy / dt - this.yawRate) * Math.min(1, dt * 2);
    // ---- 速度
    this.speed += THREE.MathUtils.clamp(wantSpeed - this.speed, -0.6 * dt, 0.6 * dt);
    this.velocity.copy(this.heading).multiplyScalar(this.speed);
    this.position.addScaledVector(this.velocity, dt);
    // 摆尾：游得越快摆得越快（约 0.25–0.4 Hz）
    this.phase += 2 * Math.PI * (0.1 + 0.075 * this.speed) * dt;
    this._place(dt);
  }

  _place() {
    const h = this.heading;
    const yaw = Math.atan2(h.x, h.z), pitch = Math.asin(THREE.MathUtils.clamp(h.y, -1, 1));
    // 转弯时向内侧倾斜（左转时左侧 +X 向下）
    const bank = THREE.MathUtils.clamp(-this.yawRate * 1.6, -0.35, 0.35);
    this.object.position.copy(this.position);
    this.object.rotation.set(-pitch, yaw, bank, 'YXZ');
    // ---- 骨骼
    for (const b of this.bones) { b.quaternion.copy(b.userData.restQuat); b.position.copy(b.userData.restPos); }
    const turn = THREE.MathUtils.clamp(-this.yawRate / 0.3, -1, 1);   // +1 = 右转（与 whale.html 相同）
    const n = this.spine.length;
    const wave = 0.022 * 1.24 * (0.8 + 0.12 * this.speed);
    this.spine.forEach((b, i) => {
      const u = i / (n - 1), m = smooth(u, 0.35, 0.8) / this._maneuverSum;
      this._rot(b, AX_X, b.userData.straighten || 0);
      this._rot(b, AX_Y, -0.2 * turn * m);
      this._rot(b, AX_X, wave * smooth(u, 0.3, 0.75) * Math.sin(this.phase - 4.2 * u));
    });
    // 胸鳍：略微张开，随摆尾轻轻上下
    for (const [s, sg] of [['L', 1], ['R', -1]]) this._rot(this.byName[`humerus_${s}`], AX_Z, sg * (0.1 + 0.08 * Math.sin(this.phase - 1.2) + 0.15 * Math.abs(turn)));
    this.object.updateMatrixWorld(true);
    for (let k = 0; k < this._samples.length; k++) {
      const s = this._samples[k];
      this.points[k].position.copy(s.local).applyMatrix4(s.bone.matrixWorld);
    }
  }

  _rot(bone, axis, angle) {
    if (!bone || !angle) return;
    const ax = axis.clone().applyQuaternion(bone.userData.parentRestWorldQuat.clone().invert());
    bone.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(ax, angle));
  }
}
