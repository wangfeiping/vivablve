// 鱼群场景里的座头鲸：加载带骨骼的座头鲸，在鱼群周围游弋，定时冲向鱼群（猛冲进食）。
//
// 约定：1 单位 = 1 米，海面 y = 0；模型头朝 +Z，+X 为鲸鱼左侧，Y 向上（与 whale.html 相同）。
// 用法：
//   const whale = new WhalePredator();
//   await whale.load('./models/humpback-whale-rigged.glb');
//   scene.add(whale.object);
//   每帧：whale.update(dt, school.centroid);
//         school.setPredators(whale.points);   // 身体上 7 个点（头 → 尾鳍）+ 每侧胸鳍 3 个点，带半径和速度
//   whale.lunge()  立刻冲向鱼群（离鱼群近了张嘴、喉囊鼓起，穿过后闭嘴，喉囊慢慢瘪下去）
//   whale.pushOut(camera.position, 0.5)  点在鲸鱼身体里或离体表不到 0.5 米时推到体外（防镜头穿模）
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
// 下颌（张嘴时跟着下颌骨转）：沿下颌骨取 3 个点，半径固定
const JAW_SAMPLES = [[0.35, 0.55], [0.7, 0.45], [1.0, 0.4]];
// 喉囊：腹中线上距吻端 2 / 3.5 / 5 米处各一个点，喉囊鼓起时向下移、变大
const POUCH_SAMPLES = [2.0, 3.5, 5.0];
const JAW_MAX = 60 * Math.PI / 180;                    // 最大张嘴角度（与模型的口腔深度相配）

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
    this.turnRate = new THREE.Vector3();                // 朝向的角速度（rad/s，轴 × 大小）
    this.jaw = 0;                                       // 张嘴 0–1（× JAW_MAX）
    this.pouch = 0;                                     // 喉囊鼓起 0–1（形变目标 pouch）
    this.openDistance = opts.openDistance ?? 12;        // 冲刺时嘴离鱼群多近开始张嘴（米）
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
    this._pouchMeshes = [];
    model.traverse((o) => {
      if (o.isSkinnedMesh) {
        o.frustumCulled = false;
        // 身体、口腔、鲸须是三块网格（三个材质）；取顶点最多的身体量尺寸
        if (!mesh || o.geometry.attributes.position.count > mesh.geometry.attributes.position.count) mesh = o;
        const k = o.morphTargetDictionary?.pouch;
        if (k !== undefined) this._pouchMeshes.push([o, k]);
      }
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
    // 碰撞用的胶囊体：身体各点依次相连（头 → 尾），每侧胸鳍的 3 个点依次相连
    this._capsules = [];
    const nBody = this._samples.length;
    for (let k = 0; k + 1 < nBody; k++) this._capsules.push([k, k + 1]);
    for (const side of ['L', 'R']) {
      let prev = -1;
      for (const [base, f, radius] of FIN_SAMPLES) {
        const b = this.byName[`${base}_${side}`];
        if (!b) continue;
        const h = b.getWorldPosition(new THREE.Vector3());
        const p = h.lerp(new THREE.Vector3(...b.userData.tail).add(model.position), f);
        this._samples.push({ bone: b, local: b.worldToLocal(p.clone()), radius });
        this.points.push({ position: new THREE.Vector3(), velocity: this.velocity, radius });
        if (prev >= 0) this._capsules.push([prev, this.points.length - 1]);
        prev = this.points.length - 1;
      }
    }
    // 下颌：左右下颌骨各 3 个点（从颞下颌关节到下颌尖），连成胶囊
    for (const side of ['L', 'R']) {
      const b = this.byName[`mandible_${side}`];
      if (!b) continue;
      const h = b.getWorldPosition(new THREE.Vector3());
      const t = new THREE.Vector3(...b.userData.tail).add(model.position);
      let prev = -1;
      for (const [f, radius] of JAW_SAMPLES) {
        this._samples.push({ bone: b, local: b.worldToLocal(h.clone().lerp(t, f)), radius });
        this.points.push({ position: new THREE.Vector3(), velocity: this.velocity, radius });
        if (prev >= 0) this._capsules.push([prev, this.points.length - 1]);
        prev = this.points.length - 1;
      }
    }
    // 喉囊：腹中线最低点上方 0.3 米处；口角之前挂在下颌骨上，之后挂在最近的椎骨上。
    // 半径和位置随 this.pouch 变（见 _place），连成一串胶囊
    const zSnout = box.max.z - c.z;
    let prevP = -1;
    for (const d of POUCH_SAMPLES) {
      const z = zSnout - d;
      let lo = Infinity;
      for (const q of verts) if (Math.abs(q.z - z) < 0.2 && Math.abs(q.x) < 0.3) lo = Math.min(lo, q.y);
      if (!isFinite(lo)) continue;
      const p = new THREE.Vector3(0, lo + 0.3, z);
      const down = p.clone().add(new THREE.Vector3(0, -1, 0));
      let b = d < 3.4 ? this.byName.mandible_L : null;
      if (!b) {
        let bd = Infinity;
        for (const s of this.spine.concat(this.byName.skull ? [this.byName.skull] : [])) {
          const dd = s.getWorldPosition(new THREE.Vector3()).distanceTo(p);
          if (dd < bd) { bd = dd; b = s; }
        }
      }
      const radius = 0.35;
      this._samples.push({ bone: b, local: b.worldToLocal(p.clone()), down: b.worldToLocal(down).sub(b.worldToLocal(p.clone())), radius, pouch: true });
      this.points.push({ position: new THREE.Vector3(), velocity: this.velocity, radius });
      if (prevP >= 0) this._capsules.push([prevP, this.points.length - 1]);
      prevP = this.points.length - 1;
    }
    // 尾鳍没有骨头：从网格里找左右鳍尖（尾部 3 米内 |x| 最大的顶点），挂在离它最近的尾椎上，
    // 鳍尖 – 尾鳍中点 – 鳍尖连成两段薄胶囊。只用来防镜头穿模，不放进 points（不改变鱼的避让）
    this._extra = [];
    const tailZ = box.min.z - c.z + 3;
    let tipL = null, tipR = null;
    for (const q of verts) {
      if (q.z > tailZ) continue;
      if (!tipL || q.x > tipL.x) tipL = q;
      if (!tipR || q.x < tipR.x) tipR = q;
    }
    if (tipL && tipR && tipL.x - tipR.x > 1.5) {
      const mid = tipL.clone().add(tipR).multiplyScalar(0.5);
      let best = null, bd = Infinity;
      for (const b of this.spine) { const d = b.getWorldPosition(new THREE.Vector3()).distanceTo(mid); if (d < bd) { bd = d; best = b; } }
      for (const q of [tipL, mid, tipR]) this._extra.push({ bone: best, local: best.worldToLocal(q.clone()), radius: 0.25 });
      this._extraPts = this._extra.map((e) => ({ position: new THREE.Vector3(), radius: e.radius }));
      this._capsules.push([-1, -2], [-2, -3]);   // 负数：_extraPts 的下标 -1 → 0
    } else this._extraPts = [];
    this.object.add(model);
    this.model = model;
    this._place(0);
    return this;
  }

  lunge() { if (this.model) { this.state = 'lunge'; this.stateTime = 0; this._closest = Infinity; } }

  // 张嘴和喉囊：冲刺时嘴离鱼群近于 openDistance 就张嘴（约 1.2 秒张满），嘴张开一半以上喉囊开始鼓；
  // 穿过鱼群 1 秒后闭嘴（约 2 秒），喉囊在嘴闭上后约 12 秒慢慢瘪下去（滤水）
  _mouth(dt, mouthDist) {
    let jawT = 0;
    if (this.state === 'lunge' && mouthDist < this.openDistance) jawT = 1;
    if (this.state === 'pass' && this.stateTime < 1) jawT = 1;
    const jr = jawT > this.jaw ? dt / 1.2 : dt / 2.0;
    this.jaw += THREE.MathUtils.clamp(jawT - this.jaw, -jr, jr);
    if (this.jaw > 0.5) this.pouch = Math.min(1, this.pouch + dt / 1.5);
    else if (this.jaw < 0.05) this.pouch = Math.max(0, this.pouch - dt / 12);
  }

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
      // 冲向鱼群：从身体中心瞄准鱼群中心（嘴在身体轴线上，身体对准了嘴也就对准了）。
      // 不能从嘴瞄：嘴在转动中心前方约 7 米，一转身嘴就横着甩，方向又跟着变；
      // 离鱼群近于 7 米时每帧来回过冲，头部剧烈抖动。
      want.copy(target).sub(this.position);
      wantSpeed = this.lungeSpeed; maxTurn = 0.5;
      // 嘴到过鱼群 4 米以内、现在又在远离，就算穿过了（冲了 40 秒还没到也放弃）
      const d = head.distanceTo(target);
      this._mouthDist = d;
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
    // 俯仰限制在 ±25°；不能浮出水面。上浮上限随深度连续变化（到限深处只能平游，再往上就得往下），
    // 不用「过了限深就硬压 -0.2」的开关：鱼群浮到 -4 米附近时鲸鱼会在限深上下每帧来回切换，头部上下抖
    const maxPitch = 25 * Math.PI / 180, sinMax = Math.sin(maxPitch);
    const maxUp = sinMax * THREE.MathUtils.clamp((this.maxDepthTop - this.position.y) / 3, -1, 1);
    want.y = THREE.MathUtils.clamp(want.y, -sinMax, Math.max(-sinMax, maxUp));
    want.normalize();
    // ---- 转向：角速度按偏差比例给出（偏差小时慢慢收拢，不一步对齐），再限制角速度和角加速度，
    // 否则在「限速转」和「一步对齐」之间切换时角速度突变，头部（离转动中心 7 米）会跳
    const prevYaw = Math.atan2(this.heading.x, this.heading.z);
    const ang = this.heading.angleTo(want);
    const wDes = new THREE.Vector3();
    if (ang > 1e-6) wDes.crossVectors(this.heading, want).normalize().multiplyScalar(Math.min(maxTurn, ang * 1.2));
    const dw = wDes.sub(this.turnRate), maxDw = 0.4 * dt;   // 角加速度上限 0.4 rad/s²
    if (dw.length() > maxDw) dw.setLength(maxDw);
    this.turnRate.add(dw);
    this.turnRate.addScaledVector(this.heading, -this.turnRate.dot(this.heading));   // 只保留改变方向的分量
    const w = this.turnRate.length();
    if (w > 1e-9) this.heading.applyAxisAngle(this.turnRate.clone().divideScalar(w), w * dt).normalize();
    const yaw = Math.atan2(this.heading.x, this.heading.z);
    let dy = yaw - prevYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.yawRate += (dy / dt - this.yawRate) * Math.min(1, dt * 2);
    // ---- 速度
    this.speed += THREE.MathUtils.clamp(wantSpeed - this.speed, -0.6 * dt, 0.6 * dt);
    this.velocity.copy(this.heading).multiplyScalar(this.speed);
    this.position.addScaledVector(this.velocity, dt);
    // 摆尾：游得越快摆得越快（约 0.25–0.4 Hz）
    this.phase += 2 * Math.PI * (0.1 + 0.075 * this.speed) * dt;
    this._mouth(dt, this.state === 'lunge' ? this._mouthDist ?? Infinity : Infinity);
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
    // 张嘴：两块下颌骨绕横轴向下转；喉囊用形变目标
    const jawA = JAW_MAX * smooth(this.jaw, 0, 1);
    this._rot(this.byName.mandible_L, AX_X, jawA);
    this._rot(this.byName.mandible_R, AX_X, jawA);
    for (const [m, k] of this._pouchMeshes) m.morphTargetInfluences[k] = this.pouch;
    this.object.updateMatrixWorld(true);
    for (let k = 0; k < this._samples.length; k++) {
      const s = this._samples[k], pt = this.points[k];
      if (s.pouch) {
        // 喉囊点：鼓起时向下移 0.6 米、半径加 1.0 米（模型里腹面最多鼓出约 1.1 米，两侧也向外鼓）
        pt.position.copy(s.down).multiplyScalar(0.6 * this.pouch).add(s.local).applyMatrix4(s.bone.matrixWorld);
        pt.radius = s.radius + 1.0 * this.pouch;
      } else pt.position.copy(s.local).applyMatrix4(s.bone.matrixWorld);
    }
    for (let k = 0; k < this._extra.length; k++) {
      const s = this._extra[k];
      this._extraPts[k].position.copy(s.local).applyMatrix4(s.bone.matrixWorld);
    }
  }

  // 把点 p 推到鲸鱼体外：身体、胸鳍、尾鳍都近似成胶囊体（两端半径不同），
  // p 离某段胶囊的表面不到 margin 米就沿法线推到 margin 处。原地修改 p，推过返回 true。
  pushOut(p, margin = 0.5) {
    if (!this.model || !this.object.visible) return false;
    const pt = (i) => (i >= 0 ? this.points[i] : this._extraPts[-i - 1]);
    const ab = new THREE.Vector3(), ap = new THREE.Vector3(), cp = new THREE.Vector3(), d = new THREE.Vector3();
    let moved = false;
    for (let iter = 0; iter < 2; iter++) {   // 两遍：推出一段后可能又落进相邻的一段
      for (const [i, j] of this._capsules) {
        const A = pt(i), B = pt(j);
        ab.subVectors(B.position, A.position);
        const L2 = ab.lengthSq();
        const t = L2 > 1e-9 ? THREE.MathUtils.clamp(ap.subVectors(p, A.position).dot(ab) / L2, 0, 1) : 0;
        cp.copy(A.position).addScaledVector(ab, t);
        const r = A.radius + (B.radius - A.radius) * t + margin;
        d.subVectors(p, cp);
        const dist = d.length();
        if (dist >= r) continue;
        if (dist < 1e-6) d.set(0, 1, 0); else d.divideScalar(dist);
        p.copy(cp).addScaledVector(d, r);
        moved = true;
      }
    }
    return moved;
  }

  _rot(bone, axis, angle) {
    if (!bone || !angle) return;
    const ax = axis.clone().applyQuaternion(bone.userData.parentRestWorldQuat.clone().invert());
    bone.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(ax, angle));
  }
}
