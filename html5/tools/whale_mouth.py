"""座头鲸张嘴：切开口缝、补口腔内部、设下颌权重、做喉囊形变目标（由 build_whale_rig.py 调用）

原模型是闭嘴的整块雕刻网格，没有口腔。这里：
  1. cut_lips()：沿模型上已有的 S 形唇线（吻端上侧 → 眼前向下 → 眼下的口角）把网格切开，
     上唇一侧归头骨，下唇一侧归下颌骨；口角以后不切（口缝到此为止）。
  2. finish()（自动蒙皮之后）：
       - 补口腔：上颚（宽平的白色骨板：中线腭脊隆起，两侧纵向凹沟）、口腔底（深盆 + 舌头隆起）、咽部（上颚和口腔底在口角后汇合），
         网格的外圈就是切口的唇缘，接缝处顶点重合，不留缝；
       - 鲸须：每侧一条从上颚边缘垂下的条带，贴图画出一片片鲸须板和下缘的须毛（alpha 裁切）；
       - 权重：上颌、上颚、鲸须只跟头骨；下唇、口腔底跟左右下颌骨；口角附近和喉部
         从下颌骨渐变到原自动权重（张嘴时口角和喉部皮肤被拉开）；
       - 形变目标 pouch：腹褶（喉囊）鼓起，口腔底跟着下沉。
口腔内部和鲸须用两个新材质，贴图在这里用程序生成（固定随机种子，每次构建结果相同）。

坐标（Blender，Z 向上）：头朝 -Y，+X 为鲸鱼左侧。下面的 yo = 相对吻端的距离（米）。
唇线数据是在 humpback-whale.glb 上量的：侧视正交图里能看到的折痕，再用网格凹度逐段校正。
"""
import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

# 唇线（侧视投影）：yo, z。口角之后是这条折痕继续向后（下颌后缘），只用来分上下区域
LIP = np.array([
    [-0.20, 3.71], [0.00, 3.71], [0.30, 3.725], [0.60, 3.70], [0.90, 3.665], [1.20, 3.62], [1.50, 3.58],
    [1.80, 3.54], [2.10, 3.495], [2.40, 3.44], [2.55, 3.395], [2.70, 3.335], [2.85, 3.255], [3.00, 3.06],
    [3.15, 2.84], [3.30, 2.75], [3.45, 2.70], [3.60, 2.645], [3.90, 2.57], [4.50, 2.58], [14.0, 2.58]])
YC = 3.45            # 口角（yo）：眼睛中心约在 yo 3.28、z 3.0，口角在眼后下方
YB = YC + 0.40       # 上颚和口腔底在口角后这里汇合（咽部）
RC = 0.70            # 口角附近下颌权重从 0 渐变到 1 的半径（米）
POUCH_MAX = 1.1      # 喉囊鼓起的最大位移（米）
FIN_GROUPS = ('scapula', 'humerus', 'radius', 'ulna', 'carpus', 'digit')

U_, J_, B_ = 1, 2, 3                                   # 面的归属：上颌 / 下颌 / 口角以后


# 上颚横截面（u ∈ [-1, 1] 横跨口腔）：中线腭脊向下突出，两侧各一条纵向凹沟，再往外是向鲸须根部
# 下斜的肩（上颌骨边缘）。数值是米
RIDGE_D, RIDGE_W = 0.30, 0.15        # 腭脊突出、半宽
GROOVE_D, GROOVE_U, GROOVE_W = 0.14, 0.40, 0.12
SHOULDER_D = 0.06
NC = 60                              # 口腔网格的列数（横向）；靠唇缘和中线都要密
_t = np.linspace(-1, 1, NC + 1)
PALATE_U = np.sin(np.pi / 2 * (0.55 * _t + 0.45 * _t ** 3))


def palate_relief(u, yo):
    a = np.abs(u)
    along = sstep(0.3, 1.3, yo) * (1 - 0.5 * sstep(YC - 0.8, YC + 0.2, yo))
    return along * (GROOVE_D * np.exp(-((a - GROOVE_U) / GROOVE_W) ** 2)
                    - RIDGE_D * np.exp(-(a / RIDGE_W) ** 2)
                    - SHOULDER_D * sstep(0.55, 0.86, a))


def zl(yo):
    return np.interp(yo, LIP[:, 0], LIP[:, 1])


def sstep(e0, e1, x):
    t = np.clip((np.asarray(x, float) - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- 1. 切口缝
def cut_lips(mesh_ob, snout_y):
    me = mesh_ob.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    nf = len(bm.faces)
    lab = np.empty(nf, np.int8)
    for f in bm.faces:
        c = f.calc_center_median()
        yo = c.y - snout_y
        lab[f.index] = B_ if yo >= YC else (U_ if c.z > zl(yo) else J_)

    # 唇线附近的结节会被平面切出小岛：上、下两区各只保留最大的连通块，其余翻到另一边
    def components(label):
        seen = np.zeros(nf, bool)
        comps = []
        for f0 in bm.faces:
            if lab[f0.index] != label or seen[f0.index]:
                continue
            stack, comp = [f0], []
            seen[f0.index] = True
            while stack:
                f = stack.pop()
                comp.append(f.index)
                for e in f.edges:
                    for g in e.link_faces:
                        if not seen[g.index] and lab[g.index] == label:
                            seen[g.index] = True
                            stack.append(g)
            comps.append(comp)
        return sorted(comps, key=len, reverse=True)

    for label, other in ((U_, J_), (J_, U_)):
        for comp in components(label)[1:]:
            lab[comp] = other
    cut = [e for e in bm.edges if len(e.link_faces) == 2
           and {lab[e.link_faces[0].index], lab[e.link_faces[1].index]} == {U_, J_}]
    # 切口上的顶点贴到唇线高度上（侧面近乎竖直，竖直挪动就是沿表面挪），去掉沿三角边走出的锯齿
    for v in {v for e in cut for v in e.verts}:
        if any(lab[f.index] == B_ for f in v.link_faces):
            continue
        v.co.z = float(zl(v.co.y - snout_y))
    bmesh.ops.split_edges(bm, edges=cut)
    layer = bm.faces.layers.int.new('mouth_part')
    for f in bm.faces:
        f[layer] = int(lab[f.index])
    bm.to_mesh(me)
    bm.free()
    me.update()
    print(f'[mouth] 口缝 {len(cut)} 条边（每侧唇缘约 {len(cut) / 2:.0f} 段）')
    return {'snout_y': snout_y}


# ---------------------------------------------------------------- 程序贴图
def _image(name, rgba):
    h, w, _ = rgba.shape
    img = bpy.data.images.new(name, w, h, alpha=True)
    img.pixels.foreach_set(np.ascontiguousarray(rgba[::-1]).astype(np.float32).ravel())
    img.pack()
    img.file_format = 'PNG'
    return img


def _noise(rng, h, w, scale):
    """平滑噪声：低分辨率随机数双线性放大"""
    gh, gw = max(2, h // scale + 2), max(2, w // scale + 2)
    g = rng.random((gh, gw))
    yy = np.linspace(0, gh - 1.001, h)
    xx = np.linspace(0, gw - 1.001, w)
    y0, x0 = yy.astype(int), xx.astype(int)
    fy, fx = (yy - y0)[:, None], (xx - x0)[None, :]
    a = g[y0][:, x0] * (1 - fx) + g[y0][:, x0 + 1] * fx
    b = g[y0 + 1][:, x0] * (1 - fx) + g[y0 + 1][:, x0 + 1] * fx
    return a * (1 - fy) + b * fy


def mouth_texture():
    """上半张：上颚（上颌骨、腭骨的腹面：象牙白的骨质顶板，中线一道淡粉的腭脊，横向细腭褶，
    两侧靠鲸须根部是灰褐的齿龈）；下半张：口腔底和舌头（浅灰带粉，纵向褶）。
    u 横跨口腔（0 = 左唇缘，1 = 右唇缘），v 从吻端到咽部。"""
    rng = np.random.default_rng(7)
    H, W = 1024, 512
    out = np.ones((H, W, 4))
    u = np.linspace(0, 1, W)[None, :]
    # 上颚
    v = np.linspace(0, 1, H // 2)[:, None]
    n = _noise(rng, H // 2, W, 24)
    fine = _noise(rng, H // 2, W, 5)
    ridge = 0.5 + 0.5 * np.cos(2 * np.pi * (v * 46 + 0.6 * np.abs(u - 0.5)))
    # 贴图按列均匀展开，而网格的列按 PALATE_U 分布：换算成网格里的 u（-1 … 1），和 palate_relief 对齐
    au = np.abs(np.interp(u, np.linspace(0, 1, len(PALATE_U)), PALATE_U))
    keel = np.exp(-(au / RIDGE_W) ** 2)                   # 腭脊（中线隆起）
    groove = np.exp(-((au - GROOVE_U) / GROOVE_W) ** 2)   # 两侧凹沟
    raphe = np.exp(-(au / 0.012) ** 2)                    # 脊顶一条细缝
    gum = sstep(0.74, 0.88, au)                           # 鲸须根部
    flank = np.exp(-((au - 1.25 * RIDGE_W) / (0.5 * RIDGE_W)) ** 2)   # 腭脊两侧的坡脚
    # 上颚朝下，平时背光，起伏主要靠贴图里画出的明暗（凹处暗、脊顶亮）来显出来
    lum = (0.84 + 0.05 * n + 0.03 * fine - 0.035 * ridge * (au < 0.74) + 0.08 * keel - 0.10 * raphe
           - 0.12 * flank - 0.22 * groove - 0.30 * gum)
    out[:H // 2, :, 0] = lum * (1.00 + 0.02 * keel)
    out[:H // 2, :, 1] = lum * (0.97 - 0.10 * keel - 0.03 * gum)
    out[:H // 2, :, 2] = lum * (0.92 - 0.08 * keel - 0.08 * gum)
    # 口腔底：纵向褶（随口宽方向分布）+ 斑驳；舌头部分（后段中间）偏粉
    v = np.linspace(0, 1, H // 2)[:, None]
    n = _noise(rng, H // 2, W, 16)
    n2 = _noise(rng, H // 2, W, 64)
    folds = (0.5 + 0.5 * np.sin(2 * np.pi * (u * 11 + 0.6 * n2))) ** 3
    tongue = sstep(0.45, 0.75, v) * np.exp(-((u - 0.5) / 0.28) ** 2)
    wall = sstep(0.1, 0.0, u) + sstep(0.9, 1.0, u)
    lum = 0.72 + 0.06 * n - 0.12 * folds - 0.25 * wall
    out[H // 2:, :, 0] = lum * (1.0 + 0.10 * tongue)
    out[H // 2:, :, 1] = lum * (0.95 - 0.10 * tongue)
    out[H // 2:, :, 2] = lum * (0.97 - 0.08 * tongue)
    out[:, :, :3] = np.clip(out[:, :, :3], 0, 1)
    return _image('whale_mouth', out)


def baleen_texture():
    """一片片鲸须板（u 方向，约 64 片一个循环），下缘是须毛；alpha 在须毛处裁出毛边。
    v = 0 在上颚根部，v = 1 在下缘。"""
    rng = np.random.default_rng(11)
    H, W, NP = 256, 1024, 64
    out = np.ones((H, W, 4))
    u = np.arange(W)[None, :] / W * NP
    v = np.linspace(0, 1, H)[:, None]
    k = np.floor(u).astype(int) % NP
    f = u - np.floor(u)
    plate_len = 0.70 + 0.12 * rng.random(NP)             # 每片板（不含须毛）的长度
    fringe_len = 0.22 + 0.10 * rng.random(NP)
    edge = np.exp(-((f - 0.5) / 0.32) ** 2)
    n = _noise(rng, H, W, 6)
    streak = _noise(rng, H, W * 4, 3)[:, ::4]
    pl, fl = plate_len[k], fringe_len[k]
    in_plate = v < pl
    # 须毛：细丝，越往下越稀
    hair = (rng.random((1, W * 2))[:, ::2] < 0.55)
    hair_end = pl + fl * (0.4 + 0.6 * rng.random((1, W)))
    in_hair = (~in_plate) & (v < hair_end) & hair
    # 鲸须板深灰，往下缘渐浅；须毛浅米色（张嘴时从口腔里看到的主要是这一层须毛）
    lum = np.where(in_plate, 0.10 + 0.05 * edge + 0.06 * streak + 0.02 * n + 0.22 * sstep(0.35, 0.9, v / pl),
                   0.62 + 0.18 * streak)
    out[:, :, 0] = lum * 1.04
    out[:, :, 1] = lum * 0.98
    out[:, :, 2] = lum * np.where(in_plate, 0.92, 0.80)
    # 板与板之间留一点缝（看得出一片片）
    gap = (f < 0.06) | (f > 0.94)
    alpha = np.where(in_plate & ~(gap & (v > 0.15)), 1.0, 0.0)
    alpha = np.where(in_hair, 1.0, alpha)
    out[:, :, 3] = alpha
    return _image('whale_baleen', out)


def _material(name, img, clip=False):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = False
    nt = m.node_tree
    bsdf = nt.nodes['Principled BSDF']
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = img
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.55
    bsdf.inputs['Metallic'].default_value = 0.0
    if clip:
        rnd = nt.nodes.new('ShaderNodeMath')
        rnd.operation = 'ROUND'                       # glTF 导出识别为 alphaMode MASK，cutoff 0.5
        nt.links.new(tex.outputs['Alpha'], rnd.inputs[0])
        nt.links.new(rnd.outputs[0], bsdf.inputs['Alpha'])
    return m


# ---------------------------------------------------------------- 2. 口腔、权重、形变目标
def _chain(bm, layer, label):
    """某一侧（上颌 / 下颌）的唇缘：边界边连成的折线，从左口角经吻端到右口角"""
    edges = [e for e in bm.edges if e.is_boundary and e.link_faces[0][layer] == label]
    adj = {}
    for e in edges:
        a, b = e.verts
        adj.setdefault(a, []).append(b)
        adj.setdefault(b, []).append(a)
    ends = [v for v, n in adj.items() if len(n) == 1]
    assert len(ends) == 2, f'唇缘应是一条折线，端点 {len(ends)} 个'
    start = max(ends, key=lambda v: v.co.x)                  # 左口角（+X）
    path, prev = [start], None
    while True:
        nxt = [w for w in adj[path[-1]] if w is not prev]
        if not nxt:
            break
        prev = path[-1]
        path.append(nxt[0])
    assert len(path) == len(adj), '唇缘有分叉'
    return path


def _resample(pts, s, t):
    t = np.atleast_1d(t)
    return np.stack([np.interp(t, s, pts[:, k]) for k in range(3)], 1)


def finish(mesh_ob, info):
    sn = info['snout_y']
    me = mesh_ob.data
    # 用于射线检测的外表面（加口腔之前）
    bm0 = bmesh.new()
    bm0.from_mesh(me)
    bvh = BVHTree.FromBMesh(bm0)
    bm0.free()

    def ray(p, d):
        hit = bvh.ray_cast(Vector(p), Vector(d))
        return hit[3] if hit[0] is not None else None

    bm = bmesh.new()
    bm.from_mesh(me)
    layer = bm.faces.layers.int['mouth_part']
    deform = bm.verts.layers.deform.verify()
    uvl = bm.loops.layers.uv.verify()
    bm.verts.ensure_lookup_table()
    chain = _chain(bm, layer, U_)
    jchain = _chain(bm, layer, J_)
    P = np.array([v.co[:] for v in chain])
    corner = {1: P[0].copy(), -1: P[-1].copy()}
    # 以吻端最前点把唇缘分成左右两半，各自按弧长参数化（0 = 吻端，1 = 口角）
    i_front = int(np.argmin(P[:, 1]))
    halves = {}
    for side, idx in ((1, np.arange(i_front, -1, -1)), (-1, np.arange(i_front, len(P)))):
        Q = P[idx]
        s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(Q, axis=0), axis=1))])
        halves[side] = (Q, s / s[-1], idx)

    # ---- 口腔网格：行 = 沿唇缘的位置（吻端 → 口角 → 咽部），列 = 横跨口腔 u ∈ [-1, 1]
    NR, NBK = 110, 10
    tf = (np.linspace(0, 1, NR + 1)) ** 1.15            # 吻端处行稍密
    rows = []                                            # 每行：左唇缘点、右唇缘点、是否在口角之后、s
    for t in tf:
        rows.append((_resample(halves[1][0], halves[1][1], t)[0], _resample(halves[-1][0], halves[-1][1], t)[0], 0.0))
    for k in range(1, NBK + 1):
        s = k / NBK
        pl, pr = corner[1].copy(), corner[-1].copy()
        for p in (pl, pr):
            p[0] *= 1 - 0.35 * s
            p[1] = sn + YC + s * (YB - YC)
        rows.append((pl, pr, s))
    us = PALATE_U          # 靠唇缘的列密（口腔底在那里陡降成侧壁），中线也密（腭脊、凹沟）

    def q_palate(u):
        return (1 - np.abs(u) ** 2.2) ** 0.6

    def p_floor(u):
        return sstep(1.0, 0.90, np.abs(u))

    palate = np.zeros((len(rows), NC + 1, 3))
    floor = np.zeros_like(palate)
    for r, (pl, pr, sback) in enumerate(rows):
        yo = 0.5 * (pl[1] + pr[1]) - sn
        shrink = 1 - sstep(0, 1, sback)
        for c, u in enumerate(us):
            base = pl + (pr - pl) * (1 - u) / 2              # u = 1 在左（+X），u = -1 在右
            up = ray(base + np.array([0, 0, 0.01]), (0, 0, 1))
            dn = ray(base - np.array([0, 0, 0.01]), (0, 0, -1))
            up = up if up is not None else 0.0
            dn = dn if dn is not None else 0.0
            # 上颚：上颌骨、腭骨的腹面是一块宽大平坦的骨板（只微微上拱），正中一道腭脊向下隆起，
            # 两侧边缘挂鲸须
            # 往上（凹沟）最多到上颌骨厚度的 0.6，吻端骨板薄，不能顶穿
            hp = min(min(0.30 * up, 0.22) * q_palate(u) + palate_relief(u, yo), 0.6 * up) * shrink
            depth = min(0.80 * dn, 1.30) * p_floor(u) * shrink
            # 舌头：口腔底后段中间隆起
            tongue = 0.45 * depth * sstep(YC - 2.2, YC - 1.0, yo) * (1 - sstep(YC - 0.3, YC + 0.2, yo)) \
                * (1 - u * u) ** 2
            palate[r, c] = base + [0, 0, hp]
            floor[r, c] = base - [0, 0, depth - tongue]
    # 吻端第一行收成一个点
    palate[0] = palate[0, NC // 2]
    floor[0] = floor[0, NC // 2]

    # 建顶点：口角之后两侧边缘和最后一行，上颚和口腔底共用
    mat_mouth = len(me.materials)
    me.materials.append(_material('whale_mouth', mouth_texture()))
    mat_baleen = len(me.materials)
    me.materials.append(_material('whale_baleen', baleen_texture(), clip=True))
    nrow = len(rows)
    vid_p, vid_f = {}, {}
    part = {}                                            # BMVert -> 'palate' | 'floor' | 'shared' | 'baleen'
    for r in range(nrow):
        for c in range(NC + 1):
            if r == 0 and c > 0:                         # 吻端一行只有一个点
                vid_p[r, c], vid_f[r, c] = vid_p[0, 0], vid_f[0, 0]
                continue
            shared = rows[r][2] > 0 and (c in (0, NC) or r == nrow - 1)
            vp = bm.verts.new(palate[r, c])
            part[vp] = 'shared' if shared else 'palate'
            vf = vp if shared else bm.verts.new(floor[r, c])
            if not shared:
                part[vf] = 'floor'
            vid_p[r, c], vid_f[r, c] = vp, vf
    def grid_faces(vid, mat, vband, flip):
        out = []
        for r in range(nrow - 1):
            for c in range(NC):
                q = [vid[r, c], vid[r, c + 1], vid[r + 1, c + 1], vid[r + 1, c]]
                uvq = [(c / NC, r), ((c + 1) / NC, r), ((c + 1) / NC, r + 1), (c / NC, r + 1)]
                if len({id(x) for x in q}) < 3:
                    continue
                if q[0] is q[1]:                         # 吻端退化：三角形
                    q, uvq = [q[0], q[2], q[3]], [uvq[0], uvq[2], uvq[3]]
                if flip:
                    q, uvq = q[::-1], uvq[::-1]
                try:
                    f = bm.faces.new(q)
                except ValueError:
                    continue
                f.material_index = mat
                f.smooth = True
                for loop, (uu, rr) in zip(f.loops, uvq):
                    loop[uvl].uv = (1 - uu, 1 - (vband[0] + (vband[1] - vband[0]) * rr / (nrow - 1)))
                out.append(f)
        return out

    fp = grid_faces(vid_p, mat_mouth, (0.0, 0.5), False)
    ff = grid_faces(vid_f, mat_mouth, (0.5, 1.0), True)
    bm.normal_update()
    # 上颚法线应朝下（朝口腔里），口腔底朝上；整片翻转
    for faces, want in ((fp, -1), (ff, 1)):
        if sum(f.normal.z * f.calc_area() for f in faces) * want < 0:
            for f in faces:
                f.normal_flip()

    # ---- 唇缘缝合：口腔网格的边（落在唇缘折线上）和切口顶点用拉链三角形连起来（零面积，只为不留缝）
    def zipper(chain_verts, chain_t, grid_verts, grid_t, mat):
        i = j = 0
        while i < len(chain_verts) - 1 or j < len(grid_verts) - 1:
            adv_chain = j == len(grid_verts) - 1 or (i < len(chain_verts) - 1 and chain_t[i + 1] <= grid_t[j + 1])
            tri = ([chain_verts[i], chain_verts[i + 1], grid_verts[j]] if adv_chain
                   else [chain_verts[i], grid_verts[j + 1], grid_verts[j]])
            if adv_chain:
                i += 1
            else:
                j += 1
            if len(set(tri)) == 3:
                try:
                    f = bm.faces.new(tri)
                    f.material_index = mat
                except ValueError:
                    pass

    assert len(jchain) == len(chain), f'上下唇缘顶点数不同：{len(chain)} / {len(jchain)}'
    for side, col in ((1, NC), (-1, 0)):
        Q, t, idx = halves[side]
        for verts, vid in ((chain, vid_p), (jchain, vid_f)):
            cv = [verts[i] for i in idx]
            gv = [vid[r, col] for r in range(NR + 1)]
            zipper(cv, t, gv, tf, mat_mouth)

    # ---- 鲸须：每侧一条，从上颚边缘（u = ±0.88）垂下，略向内斜
    baleen_rows = [r for r in range(NR + 1) if 0.35 <= 0.5 * (rows[r][0][1] + rows[r][1][1]) - sn]
    UB = 0.88
    for side in (1, -1):
        top, bot, arc = [], [], [0.0]
        for r in baleen_rows:
            pl, pr, _ = rows[r]
            yo = 0.5 * (pl[1] + pr[1]) - sn
            cu = (1 - side * UB) / 2 * NC                # 列的小数位置
            c0 = int(min(NC - 1, np.floor(cu)))
            w = cu - c0
            pt = palate[r, c0] * (1 - w) + palate[r, c0 + 1] * w
            # 口角附近唇线急降，鲸须要收短，否则闭嘴时会从口角露出来
            h = 0.08 + 0.55 * sstep(0.35, 1.7, yo) * (1 - 0.45 * sstep(2.5, 2.9, yo) - 0.5 * sstep(2.8, YC - 0.1, yo))
            dn = ray(pt - np.array([0, 0, 0.01]), (0, 0, -1))
            h = min(h, 0.85 * dn) if dn else h
            pb = pt + np.array([-side * 0.18 * h, 0, -h])
            if top:
                arc.append(arc[-1] + np.linalg.norm(pt - top[-1].co))
            top.append(bm.verts.new(pt))
            bot.append(bm.verts.new(pb))
            part[top[-1]] = part[bot[-1]] = 'baleen'
        rep = arc[-1] / (64 * 0.011)                      # 一个贴图循环 64 片，板距约 1.1 cm
        for i in range(len(top) - 1):
            q = [top[i], top[i + 1], bot[i + 1], bot[i]]
            if side < 0:
                q = q[::-1]
            f = bm.faces.new(q)
            f.material_index = mat_baleen
            f.smooth = True
            uu = [arc[i], arc[i + 1], arc[i + 1], arc[i]]
            vv = [0, 0, 1, 1]
            if side < 0:
                uu, vv = uu[::-1], vv[::-1]
            for loop, a, b in zip(f.loops, uu, vv):
                loop[uvl].uv = (a / arc[-1] * rep, 1 - b)

    # ---- 权重
    names = [g.name for g in mesh_ob.vertex_groups]
    gi = {n: i for i, n in enumerate(names)}
    for n in ('skull', 'mandible_L', 'mandible_R'):
        if n not in gi:
            gi[n] = mesh_ob.vertex_groups.new(name=n).index
            names.append(n)
    fin_idx = {gi[n] for n in names if any(n.startswith(p) for p in FIN_GROUPS)}
    jaw_idx = {gi['mandible_L'], gi['mandible_R']}
    cL, cR = corner[1], corner[-1]
    # 每个 y 处身体最低点（用于喉部权重和喉囊）
    allv = np.array([v.co[:] for v in bm.verts if v not in part])
    ybins = np.arange(-0.5, 14.5, 0.1)
    yo_all = allv[:, 1] - sn
    zbot = np.array([allv[np.abs(yo_all - b) < 0.06, 2].min() if np.any(np.abs(yo_all - b) < 0.06) else np.nan
                     for b in ybins])
    ok = ~np.isnan(zbot)
    zbot = np.interp(ybins, ybins[ok], zbot[ok])

    def zb(yo):
        return np.interp(yo, ybins, zbot)

    def w_corner(p):
        d = min(np.linalg.norm(p - cL), np.linalg.norm(p - cR))
        return float(sstep(0.05, RC, d))

    def vlabel(v):
        labs = {f[layer] for f in v.link_faces if f.material_index == 0}
        if B_ in labs or not labs:
            return B_
        return J_ if J_ in labs else U_

    def pouch(p):
        """喉囊形变：腹面最大，唇线高度为 0；从下巴到肚脐（约体长 55%）渐变"""
        yo = p[1] - sn
        line = zl(yo)
        t = np.clip((line - p[2]) / max(line - zb(yo), 0.3), 0, 1)
        lat = float(sstep(0.0, 0.85, t))
        m = POUCH_MAX * float(sstep(0.3, 2.4, yo) * (1 - sstep(5.0, 7.7, yo)))
        d = np.array([0.75 * p[0], 0.0, p[2] - (line - 0.3)])
        n = np.linalg.norm(d)
        return d / n * m * lat if n > 1e-6 else np.zeros(3)

    morph = {}
    n_jaw = 0
    for v in bm.verts:
        p = np.array(v.co[:])
        yo = p[1] - sn
        dv = v[deform]
        others = {g: w for g, w in dv.items() if g not in jaw_idx}
        fin_w = sum(w for g, w in others.items() if g in fin_idx)
        keep = 1 - min(1.0, 3 * fin_w)                    # 胸鳍上的顶点不跟下颌、不鼓
        kind = part.get(v)
        if kind is None:
            lab = vlabel(v)
            if lab == U_:
                W = 0.0
            elif lab == J_:
                W = w_corner(p)
            else:
                line = zl(yo)
                a = float(sstep(0.0, 0.2, line - p[2]))
                t = float(np.clip((line - p[2]) / max(line - zb(yo), 0.3), 0, 1))
                D = 1.2 + 3.0 * t                            # 腹面拉开的范围长，拉伸分散开
                W = a * float(np.clip(1 - (yo - YC) / D, 0, 1)) ** 1.5 * w_corner(p)
            W *= keep
            if lab != U_:
                d = pouch(p) * keep
                if np.any(d):
                    morph[v] = d
        elif kind == 'palate':
            s = max(0.0, (yo - YC) / (YB - YC))
            W = 0.5 * min(s, 1) * w_corner(p)
        elif kind == 'floor':
            s = max(0.0, (yo - YC) / (YB - YC))
            W = (1 - 0.5 * min(s, 1)) * w_corner(p)
        elif kind == 'shared':
            W = 0.5 * w_corner(p)
        else:                                             # 鲸须
            W = 0.0
        if kind == 'floor':
            # 口腔底跟着正下方那块腹面下沉（只取竖直分量的 0.92 倍）：只按腹中线的位移下沉的话，
            # 两侧会穿出鼓起的喉囊；连水平分量一起跟的话，靠唇缘的侧壁会被推出下颌外面
            hit = bvh.ray_cast(Vector(p - [0, 0, 0.005]), Vector((0, 0, -1)))
            if hit[0] is not None:
                dz = min(0.0, float(pouch(np.array(hit[0][:]))[2]))
                morph[v] = np.array([0.0, 0.0, 0.92 * dz])
        wl = W * float(np.clip(0.5 + p[0] / 0.4, 0, 1))
        rest = 1 - W
        tot = sum(others.values())
        if kind is not None or tot < 1e-6:
            others = {gi['skull']: 1.0}
            tot = 1.0
        for g in list(dv.keys()):
            del dv[g]
        for g, w in others.items():
            if w * rest / tot > 1e-4:
                dv[g] = w * rest / tot
        if wl > 1e-4:
            dv[gi['mandible_L']] = wl
        if W - wl > 1e-4:
            dv[gi['mandible_R']] = W - wl
        n_jaw += W > 0.01

    bm.verts.index_update()
    morph = {v.index: d for v, d in morph.items()}
    bm.to_mesh(me)
    bm.free()
    me.update()
    if 'mouth_part' in me.attributes:
        me.attributes.remove(me.attributes['mouth_part'])
    # ---- 形变目标
    mesh_ob.shape_key_add(name='Basis', from_mix=False)
    key = mesh_ob.shape_key_add(name='pouch', from_mix=False)
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    for i, d in morph.items():
        co[i] += d
    key.data.foreach_set('co', co.ravel())
    print(f'[mouth] 口腔：{len(fp)} + {len(ff)} 面，鲸须 2 条；跟下颌的顶点 {n_jaw}；喉囊形变顶点 {len(morph)}')
