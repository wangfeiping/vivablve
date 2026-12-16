"""座头鲸动作（由 build_whale_rig.py 调用，在 Blender 中把动作烘焙成 glTF 动画片段）

约定（Blender 坐标，Z 向上）：
  - 海面在 Z = 0（导出到 glTF 后为 y = 0）。
  - 鲸头朝 -Y，“向前游”= Y 减小；+X 为鲸鱼左侧。
  - 整体运动由 root 骨骼承担（根运动），以身体重心附近的脊柱点为转动中心。
  - 其余骨骼只做绕“静止姿势下的世界轴”的旋转：
      脊柱上下摆动 = 绕 X 轴（鲸鱼是背腹向摆尾，不是左右摆）
      胸鳍张开/弯曲 = 绕 Y 轴（体轴）
  - 1 个单位约等于 1 米（模型体长约 13.7）。

新增动作：仿照 breach() 写一个函数，在 ACTIONS 中登记即可。
"""
import math
import bpy
from mathutils import Matrix, Quaternion, Vector

FPS = 30
AX_X = Vector((1, 0, 0))   # 横轴：脊柱上下弯
AX_Y = Vector((0, 1, 0))   # 体轴：胸鳍张开、翻滚


def hermite(keys, t):
    """分段三次 Hermite 插值（Catmull-Rom 式切线），keys = [(t, value 或 tuple), ...]"""
    ts = [k[0] for k in keys]
    vs = [k[1] if isinstance(k[1], (tuple, list)) else (k[1],) for k in keys]
    n = len(ts)
    if t <= ts[0]:
        out = vs[0]
    elif t >= ts[-1]:
        out = vs[-1]
    else:
        i = max(j for j in range(n - 1) if ts[j] <= t)
        h = ts[i + 1] - ts[i]
        s = (t - ts[i]) / h

        def tan(j):
            if j == 0 or j == n - 1:
                return [0.0] * len(vs[j])
            return [(a - b) / (ts[j + 1] - ts[j - 1]) for a, b in zip(vs[j + 1], vs[j - 1])]
        m0, m1 = tan(i), tan(i + 1)
        h00, h10, h01, h11 = 2*s**3 - 3*s**2 + 1, s**3 - 2*s**2 + s, -2*s**3 + 3*s**2, s**3 - s**2
        out = [h00 * p0 + h10 * h * a + h01 * p1 + h11 * h * b
               for p0, p1, a, b in zip(vs[i], vs[i + 1], m0, m1)]
    return out if len(out) > 1 else out[0]


def smoothstep(e0, e1, x):
    x = min(1.0, max(0.0, (x - e0) / (e1 - e0)))
    return x * x * (3 - 2 * x)


# ---------------------------------------------------------------- 跃身出海（breach）
# 时间轴（秒）：
#   0.0–2.0  水下加速上冲，两次有力的摆尾
#   2.0–3.1  头先出水，几乎竖直冲出，约 2/3 身体离开水面；同时绕体轴翻转，胸鳍向两侧张开
#   3.15–4.3 到达最高点后向一侧/后仰倒下，仰身侧身拍入水中（4.3 前后入水）
#   4.3–8.0  水下减速，翻回正面，转为水平滑行
BREACH_LEN = 8.0
# (t, (重心 Y, 重心 Z, 俯仰角°[抬头为正], 翻滚角°))
BREACH_PATH = [
    (0.0, (7.0, -10.0, 32, 0)),
    (1.2, (3.6, -6.0, 55, 0)),
    (2.0, (1.8, -1.8, 70, 10)),
    (2.6, (1.0, 3.0, 76, 45)),
    (3.15, (0.5, 4.6, 70, 90)),
    (3.75, (-0.1, 3.2, 45, 130)),
    (4.3, (-0.9, 0.2, 12, 165)),
    (4.9, (-2.2, -2.2, -6, 185)),
    (6.2, (-4.8, -3.6, -4, 280)),
    (8.0, (-8.5, -3.2, 0, 360)),
]
BREACH_STROKE = [(0, 0.05), (1.8, 0.055), (2.4, 0.0), (4.6, 0.0), (5.6, 0.02), (8, 0.015)]   # 摆尾幅度（每节）
BREACH_ARCH = [(0, 0), (2.2, 0), (3.1, 1.0), (3.9, 0.4), (4.4, -0.7), (5.2, 0), (8, 0)]     # 空中背弓 / 入水屈身
BREACH_FIN = [(0, -0.15), (1.8, -0.1), (2.6, 0.6), (3.2, 0.8), (4.0, 0.7), (4.45, 1.1), (5.3, 0.3), (6.5, 0), (8, 0)]
BREACH_FOLD = [(0, 0), (2.6, 0.15), (4.45, 0.35), (5.5, 0), (8, 0)]                       # 胸鳍整体弯曲（弧度）


def breach(t, ctx):
    """返回 (身体整体变换 4x4, {骨骼名: [(世界轴, 角度), ...]})"""
    y, z, pitch, roll = hermite(BREACH_PATH, t)
    body = (Matrix.Translation(Vector((0, y, z)))
            @ Matrix.Rotation(math.radians(-pitch), 4, 'X')      # 绕 X 转负角 = 抬头（头朝 -Y）
            @ Matrix.Rotation(math.radians(roll), 4, 'Y')        # 绕体轴翻滚
            @ Matrix.Translation(-ctx['com']))
    rots = {}
    spine = ctx['spine']
    amp = hermite(BREACH_STROKE, t)
    arch = hermite(BREACH_ARCH, t)
    w = 2 * math.pi * 0.8
    for i, name in enumerate(spine):
        u = i / (len(spine) - 1)
        stroke = amp * smoothstep(0.3, 0.75, u) * math.sin(w * t - 4.2 * u)
        bend = 0.012 * arch * smoothstep(0.25, 0.9, u)
        rots[name] = [(AX_X, stroke + bend)]
    flap = 0.12 * math.sin(2 * math.pi * 1.2 * t) * smoothstep(2.2, 2.6, t) * (1 - smoothstep(4.0, 4.4, t))
    spread = hermite(BREACH_FIN, t) + flap
    fold = hermite(BREACH_FOLD, t)
    for side, sg in (('L', -1), ('R', 1)):                       # 左鳍（+X）绕 Y 转负角 = 抬起
        rots[f'humerus_{side}'] = [(AX_Y, sg * spread)]
        parts = ctx['fin_parts'][side]
        for name in parts:
            rots[name] = [(AX_Y, sg * fold / 6)]
    return body, rots


ACTIONS = {
    'breach': (breach, BREACH_LEN),
}


# ---------------------------------------------------------------- 烘焙
def bake_all(arm_ob, ctx, scene):
    """把 ACTIONS 中的每个动作逐帧烘焙成 Blender Action（导出为同名 glTF 动画片段）"""
    scene.render.fps = FPS
    bpy.context.view_layer.objects.active = arm_ob
    bpy.ops.object.mode_set(mode='POSE')
    pbs = arm_ob.pose.bones
    for pb in pbs:
        pb.rotation_mode = 'QUATERNION'
    rest_rot = {pb.name: pb.bone.matrix_local.to_3x3() for pb in pbs}
    root = pbs['root']
    root_rest = root.bone.matrix_local.copy()
    arm_ob.animation_data_create()
    made = []
    for act_name, (fn, length) in ACTIONS.items():
        action = bpy.data.actions.new(act_name)
        action.use_fake_user = True
        arm_ob.animation_data.action = action
        nframes = int(round(length * FPS))
        keyed = set()
        for f in range(nframes + 1):
            t = f / FPS
            body, rots = fn(t, ctx)
            for pb in pbs:
                pb.rotation_quaternion = Quaternion()
                pb.location = Vector()
            root.matrix = body @ root_rest
            root.keyframe_insert('location', frame=f, group='root')
            root.keyframe_insert('rotation_quaternion', frame=f, group='root')
            for name, lst in rots.items():
                q = Quaternion()
                for axis, ang in lst:
                    q = Quaternion((rest_rot[name].inverted() @ axis).normalized(), ang) @ q
                pbs[name].rotation_quaternion = q
                keyed.add(name)
            for name in keyed:
                pbs[name].keyframe_insert('rotation_quaternion', frame=f, group=name)
        action.frame_range = (0, nframes)
        made.append((act_name, length, nframes))
    for pb in pbs:
        pb.rotation_quaternion = Quaternion()
        pb.location = Vector()
    bpy.ops.object.mode_set(mode='OBJECT')
    return made
