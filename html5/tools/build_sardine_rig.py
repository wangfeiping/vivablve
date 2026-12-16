"""沙丁鱼基础骨骼绑定脚本（Blender 4.2）

用法：
  blender -b -P html5/tools/build_sardine_rig.py -- \
      html5/models/sardine-fish.glb html5/models/sardine-fish-rigged.glb

做的事：
  1. 导入原始 GLB（合并 UV 接缝处的重复顶点，避免蒙皮后接缝开裂）
  2. 按网格实测体形生成基础骨架（不是解剖级，只为实现左右扭动游动）：
       头 1 根；脊柱 spine01–spine10，从鳃盖后缘到尾柄，越往后越短；
       尾鳍上叶 / 下叶各 1 根；左右胸鳍各 1 根。
     背鳍、腹鳍、臀鳍都在中线上，跟着脊柱走，不单独设骨头。
  3. 按体长位置计算蒙皮权重（Blender 的自动权重在这个网格上会失败）：
       沿体轴在相邻骨头之间线性过渡；尾鳍按上下分给上叶 / 下叶；胸鳍整片给胸鳍骨
  4. 导出 GLB（不含动画：游动在页面里用程序驱动），并在每个关节节点 extras 中
     写入中文名、分组、骨尾坐标、是否参与蒙皮

坐标（Blender，Z 向上）：头朝 -Y，尾朝 +Y，+X 为鱼的左侧（与座头鲸脚本一致）。
原始 GLB / 导出后的 glTF：头朝 +Z，Y 向上，+X 为左侧。
沙丁鱼左右摆尾：游动时脊柱绕竖直轴（glTF 的 Y）转动。
"""
import bpy
import sys
import json
import struct
import numpy as np
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:]
SRC, DST = argv[0], argv[1]

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC, merge_vertices=True)
scene = bpy.context.scene
mesh_ob = [o for o in scene.objects if o.type == 'MESH'][0]
assert mesh_ob.matrix_world == mesh_ob.matrix_world.Identity(4), '网格对象应无变换'

V = np.empty(len(mesh_ob.data.vertices) * 3, np.float32)
mesh_ob.data.vertices.foreach_get('co', V)
V = V.reshape(-1, 3)
X, Y, Z = V.T
print(f'[rig] 顶点（合并后）: {len(V)}')

# ---------------------------------------------------------------- 体形测量
SNOUT_Y = float(Y.min())                              # 吻端（头朝 -Y）
TAIL_Y = float(Y.max())                               # 尾鳍末端
BODY_L = TAIL_Y - SNOUT_Y
print(f'[rig] 全长 {BODY_L:.3f}')


def frac_y(t): return SNOUT_Y + t * BODY_L


def body_mid_z(y, band=0.025):
    """该截面躯干（不含背鳍、腹鳍等中线薄鳍）的上下中点：只取离中线较远的顶点"""
    s = V[np.abs(Y - y) < band]
    hw = np.abs(s[:, 0]).max()
    body = s[np.abs(s[:, 0]) > 0.45 * hw]
    return float((body[:, 2].min() + body[:, 2].max()) / 2)


def half_w(y, band=0.025):
    return float(np.abs(V[np.abs(Y - y) < band][:, 0]).max())


# 关键位置（占全长的比例，按网格测量）：鳃盖后缘约 20%，尾柄最细处约 82%
GILL_F, PED_F = 0.20, 0.82
Y_GILL, Y_PED = frac_y(GILL_F), frac_y(PED_F)

# 尾柄精确定位：在 75%–86% 之间找体高最小的截面（尾鳍很薄，不能用宽度判断）
def height(y, band=0.025):
    s = V[np.abs(Y - y) < band]
    return float(s[:, 2].max() - s[:, 2].min())


ys = np.linspace(frac_y(0.75), frac_y(0.86), 23)
Y_PED = float(ys[np.argmin([height(y) for y in ys])])

# 尾鳍上下叶尖端：尾柄之后最高 / 最低的顶点
T = V[Y > Y_PED + 0.05]
TIP_U = T[np.argmax(T[:, 2])]
TIP_D = T[np.argmin(T[:, 2])]

# 胸鳍：躯干两侧伸出最远的那一小片（左侧 +X 测量，右侧镜像）
hw_body = np.array([half_w(y) for y in np.linspace(frac_y(0.15), frac_y(0.5), 30)])
P = V[(X > np.percentile(hw_body, 90) * 0.98) & (Y > frac_y(0.15)) & (Y < frac_y(0.45))]
PEC_ROOT = P[np.argmin(P[:, 1])]                      # 最靠前的一点作鳍根
PEC_TIP = P[np.argmax(P[:, 1])]                       # 最靠后的一点作鳍尖
print(f'[rig] 鳃盖 y={Y_GILL:.3f}  尾柄 y={Y_PED:.3f}  胸鳍 {PEC_ROOT.round(3)} → {PEC_TIP.round(3)}  '
      f'尾鳍上叶尖 {TIP_U.round(3)} 下叶尖 {TIP_D.round(3)}')


def spine_pt(y):
    return Vector((0.0, y, body_mid_z(y)))


# ---------------------------------------------------------------- 建骨架
arm = bpy.data.armatures.new('sardine_skeleton')
arm_ob = bpy.data.objects.new('sardine-fish-rig', arm)
scene.collection.objects.link(arm_ob)
bpy.context.view_layer.objects.active = arm_ob
bpy.ops.object.mode_set(mode='EDIT')
eb = arm.edit_bones
META = {}
UP = Vector((0, 0, 1))


def bone(name, zh, group, head, tail, parent=None, connect=False, deform=True, roll_to=UP):
    b = eb.new(name)
    b.head, b.tail = Vector(head), Vector(tail)
    b.align_roll(roll_to)
    if parent:
        b.parent = eb[parent]
        b.use_connect = connect
    b.use_deform = deform
    META[name] = {'zh': zh, 'group': group, 'deform': deform}
    return b


bone('root', '根', 'root', (0, 0, 0), (0, -0.2, 0), deform=False)

# 脊柱 10 节：鳃盖 → 尾柄，前长后短（尾部关节更密，弯得更圆滑）
N_SPINE = 10
w = np.linspace(1.2, 0.8, N_SPINE)
cuts = Y_GILL + np.concatenate([[0], np.cumsum(w)]) / w.sum() * (Y_PED - Y_GILL)
SPINE = []
prev = 'root'
for i in range(N_SPINE):
    nm = f'spine{i + 1:02d}'
    bone(nm, f'脊柱 {i + 1}', 'spine', spine_pt(cuts[i]), spine_pt(cuts[i + 1]),
         parent=prev, connect=prev != 'root')
    SPINE.append(nm)
    prev = nm

# 头：鳃盖处 → 吻端
y_s = SNOUT_Y + 0.03
bone('head', '头', 'head', spine_pt(Y_GILL), (0, y_s, body_mid_z(SNOUT_Y + 0.06)), parent='spine01')

# 尾鳍上叶、下叶：尾柄 → 叶尖
ped = spine_pt(Y_PED)
for nm, zh, tip in (('caudal_U', '尾鳍上叶', TIP_U), ('caudal_D', '尾鳍下叶', TIP_D)):
    bone(nm, zh, 'caudal', ped, (0, float(tip[1]), float(tip[2])), parent=SPINE[-1],
         roll_to=Vector((1, 0, 0)))

# 胸鳍：左右各一根，挂在 spine02 上
for side, sx, szh in (('L', 1, '左'), ('R', -1, '右')):
    h = (sx * float(PEC_ROOT[0]) * 0.85, float(PEC_ROOT[1]), float(PEC_ROOT[2]))
    t = (sx * float(PEC_TIP[0]), float(PEC_TIP[1]), float(PEC_TIP[2]))
    bone(f'pectoral_{side}', f'{szh}胸鳍', 'pectoral', h, t, parent='spine02')

tails = {b.name: tuple(b.tail) for b in eb}
bpy.ops.object.mode_set(mode='OBJECT')
n_def = sum(1 for m in META.values() if m['deform'])
print(f'[rig] 骨骼 {len(META)} 根，参与蒙皮 {n_def} 根')

# ---------------------------------------------------------------- 蒙皮
# 控制点：(骨头, 体轴位置)。顶点按 Y 落在哪两个控制点之间，就在这两根骨头间线性分配；
# 头部整体刚性，尾鳍部分再按上下分给上叶 / 下叶。
mids = [(SPINE[i], (cuts[i] + cuts[i + 1]) / 2) for i in range(N_SPINE)]
CTRL = [('head', Y_GILL - 0.08)] + mids + [('caudal', Y_PED + 0.08)]
cy = np.array([c[1] for c in CTRL])
idx = np.clip(np.searchsorted(cy, Y) - 1, 0, len(CTRL) - 2)
f = np.clip((Y - cy[idx]) / (cy[idx + 1] - cy[idx]), 0, 1)
W = {}                                                # 骨头名 -> 每顶点权重


def add(name, wv):
    W[name] = W.get(name, 0) + wv


for k in range(len(CTRL)):
    wk = np.where(idx == k, 1 - f, 0) + np.where(idx == k - 1, f, 0)
    add(CTRL[k][0], wk)
zc = body_mid_z(Y_PED)
up = np.clip((Z - zc) / 0.04 + 0.5, 0, 1)             # 中线上下 ±0.02 内平滑过渡
cw = W.pop('caudal')
add('caudal_U', cw * up)
add('caudal_D', cw * (1 - up))

# 胸鳍：伸出躯干的那一片
body_hw = half_w(float(PEC_ROOT[1]) - 0.06)
for side, sx in (('L', 1), ('R', -1)):
    m = (sx * X > body_hw + 0.004) & (Y > float(PEC_ROOT[1]) - 0.02) & (Y < float(PEC_TIP[1]) + 0.02)
    for n in W:
        W[n] = np.where(m, 0, W[n])
    add(f'pectoral_{side}', m.astype(float))
    print(f'[rig] {side} 胸鳍顶点: {int(m.sum())}')

for name, wv in W.items():
    vg = mesh_ob.vertex_groups.new(name=name)
    for vi in np.flatnonzero(wv > 1e-4):
        vg.add([int(vi)], float(wv[vi]), 'REPLACE')
mesh_ob.parent = arm_ob
mod = mesh_ob.modifiers.new('Armature', 'ARMATURE')
mod.object = arm_ob

unweighted = sum(1 for v in mesh_ob.data.vertices if sum(g.weight for g in v.groups) < 1e-4)
print(f'[rig] 无权重顶点: {unweighted}')
used = {mesh_ob.vertex_groups[g.group].name for v in mesh_ob.data.vertices for g in v.groups if g.weight > 0.01}
print(f'[rig] 实际影响网格的骨骼: {len(used)} / {n_def}；未影响: '
      f'{sorted(n for n, m in META.items() if m["deform"] and n not in used)}')

# ---------------------------------------------------------------- 导出
bpy.ops.export_scene.gltf(
    filepath=DST, export_format='GLB', export_yup=True,
    export_skins=True, export_def_bones=False, export_animations=False,
    export_image_format='AUTO', export_extras=False,
)


def to_gltf(p):
    return [round(p[0], 5), round(p[2], 5), round(-p[1], 5)]


with open(DST, 'rb') as f:
    data = f.read()
jlen = struct.unpack('<I', data[12:16])[0]
gj = json.loads(data[20:20 + jlen])
rest = data[20 + jlen:]
for node in gj['nodes']:
    m = META.get(node.get('name'))
    if m:
        node['extras'] = {**m, 'tail': to_gltf(tails[node['name']])}
gj['asset']['extras'] = {
    'model_source': 'Mint "Sardine Fish" https://mint.gg/free-3d-models/sardine-fish (CC0 1.0)',
    'rig': 'html5/tools/build_sardine_rig.py — basic sardine skeleton (head, 10 spine, 2 caudal, 2 pectoral)',
}
js = json.dumps(gj, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
js += b' ' * (-len(js) % 4)
out = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + len(rest)) + struct.pack('<II', len(js), 0x4E4F534A) + js + rest
with open(DST, 'wb') as f:
    f.write(out)
print(f'[rig] 已导出 {DST}（{len(out) / 1048576:.1f} MB）')
