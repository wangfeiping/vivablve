# 模型来源

## humpback-whale.glb — 座头鲸

- **来源**：Grab3D「Humpback Whale」 https://grab3d.com/models/animals/humpback-whale/
- **授权**：CC0 1.0
- `humpback-whale-rigged.glb` 是在它上面由 `tools/build_whale_rig.py` 加骨骼生成的；
  张嘴部分（`tools/whale_mouth.py`）沿唇线切开了口缝，补了口腔内部（上颚、口腔底、舌头、鲸须，
  上颚照实拍照片做成宽平的白色骨板：中线腭脊向下隆起约 30 cm，两侧各一条纵向凹沟；鲸须的须毛为浅米色；
  贴图为程序生成），下颌骨可张开约 60°，另有喉囊鼓起的形变目标 `pouch`。
  网格分三块：身体（原贴图）、口腔、鲸须（alpha 裁切）

## sardine-fish.glb — 沙丁鱼

- **来源**：Mint 免费模型库「Sardine Fish」 https://mint.gg/free-3d-models/sardine-fish
  （下载地址 https://mint.gg/free-3d-models/download/sardine-fish ，原始 GLB，未改动）
- **作者**：页面未署名个人作者，由 Mint 生成，创建日期 2026-12-05
- **授权**：CC0 1.0 Universal（https://creativecommons.org/publicdomain/zero/1.0/ ），
  网格和 3 张贴图都在内；可商用、可修改、可再发布，不要求署名
- **下载日期**：2026-12-17（1,969,912 字节，SHA-1 f098a74051dcf8e8ce5a18085a3e51320627c534）
- **内容**：glTF 2.0 二进制，1 个网格（13,534 顶点 / 19,490 三角面），1 个 PBR 材质，
  3 张内嵌 JPEG 贴图（颜色、金属度/粗糙度、法线）；静态网格，没有骨骼和动画
- `sardine-fish-rigged.glb` 是在它上面由 `tools/build_sardine_rig.py` 加基础骨骼（头、脊柱 10 节、
  尾鳍上下叶、左右胸鳍）生成的，游动在 `sardine-rig.html` 里用程序驱动
- `sardine-fish-lod.glb` 是鱼群用的四级 LOD（由 `tools/build_sardine_lod.py` 从带骨骼模型生成）：
  LOD0 / LOD1 / LOD2 约 2,500 / 800 / 200 三角面（减面），LOD3 20 三角面（按实测尺寸手工搭建），
  共用同一套骨骼；每级各有一张从原始模型烘焙的 512² 颜色贴图和法线贴图；
  LOD1 另有烘焙的金属度 / 粗糙度贴图，其余级别金属度 / 粗糙度为固定值
- **坐标**：Y 轴向上，头朝 +Z，鱼身沿 Z 轴，包围盒约 0.36 × 0.61 × 1.89（文件单位，不是真实尺寸，
  真实沙丁鱼约 0.15–0.25 m，用到场景里需要缩放）
