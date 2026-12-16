"""沙丁鱼鱼群用的多级 LOD 模型（Blender 4.2）

用法：
  blender -b -P html5/tools/build_sardine_lod.py -- \
      html5/models/sardine-fish-rigged.glb html5/models/sardine-fish-lod.glb

输入是 build_sardine_rig.py 生成的带骨骼模型。做的事：
  1. 导入带骨骼模型（合并 UV 接缝处的重复顶点）
  2. 复制出四份网格，用「塌陷」减面到约 2,500 / 800 / 200 三角面（LOD0–LOD2），
     左右对称减面；顶点组（蒙皮权重）随减面插值保留，各级共用同一套骨骼。
     20 面的 LOD3 减面做不到（鳍、眼睛是分开的零件，最少剩一百多面），改为按实测尺寸手工搭建
  3. 贴图：每级重新展 UV，从原始高模烘焙 512² 颜色贴图和法线贴图
     （减面会拉花接缝处的贴图坐标，原法线贴图也不适配低模）；
     金属度/粗糙度：LOD1 另烘焙一张 512² 贴图，保留原模型的金属光泽变化；
     其余级别改为固定值（取原贴图在鱼身上的平均值）
  4. 导出 GLB，各级网格分别命名 sardine_LOD0 … LOD3，
     并把带骨骼模型里关节节点的 extras（中文名、分组、骨尾坐标）原样带过来

用途：靠近镜头 / 鲸鱼的少量鱼用 LOD0 + 骨骼蒙皮；其余鱼用 LOD1–LOD3 实例化，
在顶点着色器里按体轴位置重现同样的身体波动（不用骨骼）。
"""
import bpy
import sys
import json
import struct
import numpy as np

argv = sys.argv[sys.argv.index('--') + 1:]
SRC, DST = argv[0], argv[1]
TARGETS = (('sardine_LOD0', 2500), ('sardine_LOD1', 800), ('sardine_LOD2', 200), ('sardine_LOD3', 20))
# 烘焙时从低模表面往外 / 往里找高模的距离：面越少，低模离高模越远，要找得越远；
# 但胸鳍等薄片太远会打到另一面，所以面多的级别用小距离
CAGE = {'sardine_LOD0': (0.008, 0.03), 'sardine_LOD1': (0.015, 0.05), 'sardine_LOD2': (0.03, 0.10),
        'sardine_LOD3': (0.25, 0.60)}
# 这些级别额外烘焙金属度/粗糙度贴图，保留原模型侧身银光的明暗变化；其余级别用固定值
KEEP_MR = {'sardine_LOD1'}
TEX_SIZE = 512

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC, merge_vertices=True)
scene = bpy.context.scene
arm_ob = [o for o in scene.objects if o.type == 'ARMATURE'][0]
src_ob = [o for o in scene.objects if o.type == 'MESH'][0]


def tri_count(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    m = ob.evaluated_get(dg).to_mesh()
    m.calc_loop_triangles()
    n = len(m.loop_triangles)
    ob.evaluated_get(dg).to_mesh_clear()
    return n


n_src = sum(len(p.vertices) - 2 for p in src_ob.data.polygons)
print(f'[lod] 原始: {len(src_ob.data.vertices)} 顶点, {n_src} 三角面')

# ---------------------------------------------------------------- 手工低模（LOD3）
# 网格里鳍、眼睛等是分开的零件，减面最少只能到一百多个面；
# 所以 20 面的一级按实测尺寸手工搭：头部是吻端（上下两点）—鳃盖截面—最宽截面（各取上下左右 4 点，14 面），
# 身体后段是最宽截面—尾柄的锥（4 面），尾鳍上下叶各 1 个三角形（2 面，双面材质）。权重从原始网格最近的表面拷贝。
SV = np.empty(len(src_ob.data.vertices) * 3, np.float32)
src_ob.data.vertices.foreach_get('co', SV)
SV = SV.reshape(-1, 3)
SX, SY, SZ = SV.T


def section(y, band=0.025):
    """该截面的躯干（不含中线薄鳍）：上、下、半宽"""
    s = SV[np.abs(SY - y) < band]
    hw = np.abs(s[:, 0]).max()
    body = s[np.abs(s[:, 0]) > 0.45 * hw]
    return float(body[:, 2].max()), float(body[:, 2].min()), float(hw)


def build_proxy(name):
    y0, y1 = float(SY.min()), float(SY.max())
    L = y1 - y0
    st, sb, _ = section(y0 + 0.03 * L)                   # 吻端的上下缘
    ys = y0 + 0.01 * L
    yg = y0 + 0.20 * L                                   # 鳃盖截面
    gt, gb, ghw = section(yg)
    ym = y0 + 0.42 * L                                   # 最宽截面
    top, bot, hw = section(ym)
    yp = y0 + 0.82 * L                                   # 尾柄
    pt, pb, _ = section(yp)
    tail = SV[SY > yp + 0.05]
    tu, td = tail[np.argmax(tail[:, 2])], tail[np.argmin(tail[:, 2])]
    mid_z = (top + bot) / 2
    g_mid = (gt + gb) / 2
    verts = [
        (0, ys, st), (0, ys, sb),                        # 0–1 吻端上、下缘
        (0, yg, gt), (ghw, yg, g_mid), (0, yg, gb), (-ghw, yg, g_mid),   # 2–5 鳃盖截面 上 左 下 右
        (0, ym, top), (hw, ym, mid_z), (0, ym, bot), (-hw, ym, mid_z),   # 6–9 最宽截面 上 左 下 右
        (0, yp, (pt + pb) / 2),                          # 10 尾柄
        (0, float(tu[1]), float(tu[2])),                 # 11 尾鳍上叶尖
        (0, float(td[1]), float(td[2])),                 # 12 尾鳍下叶尖
        (0, y0 + 0.955 * L, (pt + pb) / 2),              # 13 尾鳍缺刻
    ]
    faces = [
        # 头部 14 面：吻端（上下两点）→ 鳃盖截面 6 面，鳃盖截面 → 最宽截面 8 面
        (0, 2, 3), (0, 3, 1), (1, 3, 4), (0, 1, 5), (0, 5, 2), (1, 4, 5),
        (2, 6, 7), (2, 7, 3), (3, 7, 8), (3, 8, 4), (4, 8, 9), (4, 9, 5), (5, 9, 6), (5, 6, 2),
        # 身体后段 4 面：最宽截面 → 尾柄
        (10, 7, 6), (10, 8, 7), (10, 9, 8), (10, 6, 9),
        # 尾鳍 2 面
        (10, 11, 13), (10, 13, 12)]
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    ob.parent = arm_ob
    # 蒙皮权重：从原始网格插值拷贝
    dt = ob.modifiers.new('Weights', 'DATA_TRANSFER')
    dt.object = src_ob
    dt.use_vert_data = True
    dt.data_types_verts = {'VGROUP_WEIGHTS'}
    dt.vert_mapping = 'POLYINTERP_NEAREST'
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')                 # 面的朝向统一向外
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.datalayout_transfer(modifier='Weights')
    bpy.ops.object.modifier_apply(modifier='Weights')
    bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)
    arm_mod = ob.modifiers.new('Armature', 'ARMATURE')
    arm_mod.object = arm_ob
    for poly in me.polygons:
        poly.use_smooth = True
    print(f'[lod] {name}: {len(me.vertices)} 顶点, {len(me.polygons)} 三角面（手工搭建）')
    return ob


# ---------------------------------------------------------------- 减面
PROXY_BELOW = 50                                         # 目标面数低于此值时手工搭建
lods = []
for name, target in TARGETS:
    if target < PROXY_BELOW:
        lods.append(build_proxy(name))
        continue
    ob = src_ob.copy()
    ob.data = src_ob.data.copy()
    ob.name = ob.data.name = name
    scene.collection.objects.link(ob)
    # 骨骼修改器要排在减面之后，减面作用在静止姿势上
    dec = ob.modifiers.new('Decimate', 'DECIMATE')
    dec.decimate_type = 'COLLAPSE'
    dec.use_symmetry = True
    dec.symmetry_axis = 'X'
    dec.use_collapse_triangulate = True
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.modifier_move_to_index(modifier='Decimate', index=0)
    # 二分查找比例，使三角面数接近目标
    lo, hi = 0.0, 1.0
    for _ in range(18):
        dec.ratio = (lo + hi) / 2
        if tri_count(ob) > target:
            hi = dec.ratio
        else:
            lo = dec.ratio
    dec.ratio = lo
    ratio = lo
    bpy.ops.object.modifier_apply(modifier='Decimate')
    # 减面后留下的孤立顶点（不属于任何三角面）删掉
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.delete_loose(use_verts=True, use_edges=True, use_faces=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    print(f'[lod] {name}: {len(ob.data.vertices)} 顶点, {tris} 三角面（比例 {ratio:.4f}）')
    lods.append(ob)
# ---------------------------------------------------------------- 贴图：从原始高模烘焙
# 减面会把 UV 接缝处的贴图坐标拉花，原法线贴图也只适配高模表面。
# 所以每级 LOD 重新展 UV，把原始模型的颜色和表面法线（含原法线贴图）烘焙成 512² 贴图。
src_mat = src_ob.active_material
snt = src_mat.node_tree
sbsdf = next(n for n in snt.nodes if n.type == 'BSDF_PRINCIPLED')


def linked_image(socket):
    """沿连线往上找到图像节点（中间可能隔着分离颜色、法线贴图节点）"""
    stack = [l.from_node for l in socket.links]
    while stack:
        n = stack.pop()
        if n.type == 'TEX_IMAGE':
            return n
        for i in n.inputs:
            stack += [l.from_node for l in i.links]
    return None


metal, rough = 0.0, 0.5
img_mr = linked_image(sbsdf.inputs['Roughness']) or linked_image(sbsdf.inputs['Metallic'])
if img_mr:
    px = np.array(img_mr.image.pixels[:], np.float32).reshape(-1, 4)
    body = px[px[:, 2] + px[:, 1] > 0.02]                 # 去掉贴图上没用到的空白区
    rough = float(body[:, 1].mean())
    metal = float(body[:, 2].mean())
    print(f'[lod] 金属度/粗糙度贴图平均: metallic {metal:.3f}, roughness {rough:.3f}')
# 烘焙颜色时高模金属度要为 0，否则 Cycles 的漫反射颜色会被金属度压暗
for sname in ('Roughness', 'Metallic'):
    for l in list(sbsdf.inputs[sname].links):
        snt.links.remove(l)
sbsdf.inputs['Metallic'].default_value = 0.0

scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = 4
bake = scene.render.bake
bake.use_selected_to_active = True
bake.margin = 6


def new_image(name, non_color):
    im = bpy.data.images.new(name, TEX_SIZE, TEX_SIZE, alpha=False)
    if non_color:
        im.colorspace_settings.name = 'Non-Color'
    return im


for ob in lods:
    # 新 UV：清掉旧的，按角度自动分块展开
    me = ob.data
    while me.uv_layers:
        me.uv_layers.remove(me.uv_layers[0])
    me.uv_layers.new(name='UVMap')
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.02, scale_to_bounds=True)
    bpy.ops.object.mode_set(mode='OBJECT')

    # 新材质：颜色贴图 + 法线贴图，金属度/粗糙度用固定值
    mat = bpy.data.materials.new(ob.name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes['Principled BSDF']
    bsdf.inputs['Metallic'].default_value = metal
    bsdf.inputs['Roughness'].default_value = rough
    col_img, nor_img = new_image(ob.name + '_color', False), new_image(ob.name + '_normal', True)
    col_node = nt.nodes.new('ShaderNodeTexImage'); col_node.image = col_img
    nor_node = nt.nodes.new('ShaderNodeTexImage'); nor_node.image = nor_img
    nmap = nt.nodes.new('ShaderNodeNormalMap')
    nt.links.new(col_node.outputs['Color'], bsdf.inputs['Base Color'])
    nt.links.new(nor_node.outputs['Color'], nmap.inputs['Color'])
    nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])
    me.materials.clear()
    me.materials.append(mat)
    if ob.name in {n for n, t in TARGETS if t < PROXY_BELOW}:
        mat.use_backface_culling = False                 # 尾鳍是单片三角形，两面都要看得见
    else:
        mat.use_backface_culling = True

    bpy.ops.object.select_all(action='DESELECT')
    src_ob.select_set(True)
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bake.cage_extrusion, bake.max_ray_distance = CAGE[ob.name]
    for node, kind in ((col_node, 'DIFFUSE'), (nor_node, 'NORMAL')):
        nt.nodes.active = node
        if kind == 'DIFFUSE':
            bpy.ops.object.bake(type='DIFFUSE', pass_filter={'COLOR'})
        else:
            bpy.ops.object.bake(type='NORMAL', normal_space='TANGENT')
        node.image.pack()
    msg = '颜色 + 法线'
    if ob.name in KEEP_MR and img_mr:
        # 金属度/粗糙度：把原贴图接到高模的自发光上，用 EMIT 烘焙原样拷贝（G 粗糙度，B 金属度）
        mr_img = new_image(ob.name + '_metal_rough', True)
        mr_node = nt.nodes.new('ShaderNodeTexImage'); mr_node.image = mr_img
        sep = nt.nodes.new('ShaderNodeSeparateColor')
        nt.links.new(mr_node.outputs['Color'], sep.inputs['Color'])
        nt.links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
        nt.links.new(sep.outputs['Blue'], bsdf.inputs['Metallic'])
        em = snt.links.new(img_mr.outputs['Color'], sbsdf.inputs['Emission Color'])
        sbsdf.inputs['Emission Strength'].default_value = 1.0
        nt.nodes.active = mr_node
        bpy.ops.object.bake(type='EMIT')
        mr_img.pack()
        snt.links.remove(em)
        sbsdf.inputs['Emission Strength'].default_value = 0.0
        msg += ' + 金属度/粗糙度'
    print(f'[lod] {ob.name}: 已烘焙 {TEX_SIZE}² {msg}贴图')

bpy.data.objects.remove(src_ob)

# ---------------------------------------------------------------- 导出
bpy.ops.object.select_all(action='DESELECT')
arm_ob.select_set(True)
for ob in lods:
    ob.select_set(True)
bpy.ops.export_scene.gltf(
    filepath=DST, export_format='GLB', export_yup=True, use_selection=True,
    export_skins=True, export_def_bones=False, export_animations=False,
    export_image_format='JPEG', export_jpeg_quality=90, export_extras=False,
)

# 关节节点 extras 从输入文件按名字带过来
def read_glb(path):
    with open(path, 'rb') as f:
        data = f.read()
    jlen = struct.unpack('<I', data[12:16])[0]
    return json.loads(data[20:20 + jlen]), data[20 + jlen:]


src_json, _ = read_glb(SRC)
extras = {n['name']: n['extras'] for n in src_json['nodes'] if 'extras' in n and 'name' in n}
gj, rest = read_glb(DST)
for node in gj['nodes']:
    if node.get('name') in extras:
        node['extras'] = extras[node['name']]
gj['asset']['extras'] = {
    **src_json['asset'].get('extras', {}),
    'lod': 'html5/tools/build_sardine_lod.py — ' + ', '.join(f'{n} ~{t} tris' for n, t in TARGETS)
           + f'; per-LOD {TEX_SIZE}² color + normal baked from the original; metallic/roughness baked for '
           + ', '.join(sorted(KEEP_MR)) + ', constant elsewhere',
}
js = json.dumps(gj, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
js += b' ' * (-len(js) % 4)
out = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + len(rest)) + struct.pack('<II', len(js), 0x4E4F534A) + js + rest
with open(DST, 'wb') as f:
    f.write(out)
print(f'[lod] 已导出 {DST}（{len(out) / 1024:.0f} KB）')
