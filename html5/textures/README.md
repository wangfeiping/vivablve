# 贴图来源

## waternormals.jpg — 海面法线贴图

- **来源**：three.js 示例贴图（r170）
  https://raw.githubusercontent.com/mrdoob/three.js/r170/examples/textures/waternormals.jpg
- **授权**：随 three.js 仓库以 MIT 许可发布（https://github.com/mrdoob/three.js/blob/r170/LICENSE）
- **下载日期**：2026-12-16
- **用途**：`env/ocean.js` 中的海面（`Water.js`）和从水下看到的海面底面

## aialik-glaciers-panorama.jpg — 远处雪山与天空（海洋环境背景）

- **原图**：「Pederson and Aialik Glaciers (9027082360).jpg」，Wikimedia Commons
  https://commons.wikimedia.org/wiki/File:Pederson_and_Aialik_Glaciers_(9027082360).jpg
  原始来源：美国国家公园管理局阿拉斯加地区的 Flickr 账号
  https://www.flickr.com/photos/alaskanps/9027082360/
- **作者**：National Park Service, Alaska Region（美国国家公园管理局阿拉斯加地区）
- **拍摄**：2013-06-05 07:02，阿拉斯加 Kenai Fjords 国家公园 Aialik Bay（与原先的背景同一海湾），
  Nikon D3100，17 mm（等效 25 mm），清晨阳光照在 Pedersen 与 Aialik 冰川和周围雪山上
- **授权**：公有领域（Public domain）——美国联邦政府雇员在职务中创作的作品，
  Commons 标注为 PD-USGov-NPS（https://commons.wikimedia.org/wiki/Template:PD-USGov-NPS）。
  可以自由使用、修改和再发布，不要求署名，改动后的图片也没有任何许可条件。
  该页面同时带有一个从 Flickr 照搬过来的 CC BY 2.0 标签，对公有领域作品没有约束力；
  Kenai Fjords 国家公园的说明见 https://www.nps.gov/kefj/learn/photosmultimedia/index.htm
- **下载日期**：2026-12-16（原图 4608×3072，4,155,597 字节，SHA-1 2c5516048b80f6caacce0696cedbd332bf0f7ece，
  与 Commons 记录的 SHA-1 一致）
  https://upload.wikimedia.org/wikipedia/commons/6/68/Pederson_and_Aialik_Glaciers_%289027082360%29.jpg
- **改动**（Python / Pillow）：
  1. 绕画面中心逆时针转 0.45°，把略微倾斜的海岸线转平；
  2. 裁出第 412–3712 列、第 1720–2480 行（3300×760），海岸线在第 700 行，下方的近处海面和沙滩裁掉；
     左边去掉一座贴着画面边缘的陡峭山峰（镜像拼接时会变成一座对称的尖峰），从平缓的冰原开始；
     右边在暗色的树林前截止；
  3. 不缩放，JPEG 质量 90。
  ```python
  from PIL import Image
  im = Image.open('Pederson_and_Aialik_Glaciers_(9027082360).jpg')
  im = im.rotate(0.45, resample=Image.BICUBIC, center=(2304, 1536))
  im = im.crop((412, 1720, 3712, 2480))
  im.save('aialik-glaciers-panorama.jpg', quality=90, optimize=True)
  ```
  结果：3300×760，SHA-1 a4e7958630a77ab0c066e35f6ad9aecb00e207b4
- **用法**：`env/ocean.js` 的 `_buildBackdrop()`（参数见 `PANO`）。照片是普通透视照片（不是 360°），
  按透视关系贴在跟随相机的背景球上。裁出的宽度对应水平 51.9°（17 mm 镜头、APS-C 画幅宽 23.1 mm：
  焦距 3391 像素），镜像/正向/镜像……逐份拼成朝 -X 的半圈雪山，
  两端的山稍微变矮并隐入雾气；另一半没有山，只有天空和海平线；
  照片里的天空换成按行平均的天空色（去掉镜头暗角造成的接缝），照片顶边附近的云逐渐换成平均天空，
  照片顶边以上渐变到天顶。同一个背景也用来生成环境光照（PMREM）和海面倒影。

## 已移除：aialik-bay-panorama.jpg

2026-12-16 之前的背景照片「Aialik Bay, Kenai Fjords National Park, Alaska.jpg」（Rac80209，CC BY-SA 4.0，
https://commons.wikimedia.org/wiki/File:Aialik_Bay,_Kenai_Fjords_National_Park,_Alaska.jpg ）。
CC BY-SA 要求署名，改动后的图片也必须以同样的许可发布，限制较多，所以换成了上面的公有领域照片。
仓库历史中较早的提交仍包含这张图片，那些版本仍受 CC BY-SA 4.0 约束。
