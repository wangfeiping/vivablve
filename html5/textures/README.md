# 贴图来源

## waternormals.jpg — 海面法线贴图

- **来源**：three.js 示例贴图（r170）
  https://raw.githubusercontent.com/mrdoob/three.js/r170/examples/textures/waternormals.jpg
- **授权**：随 three.js 仓库以 MIT 许可发布（https://github.com/mrdoob/three.js/blob/r170/LICENSE）
- **下载日期**：2026-12-16
- **用途**：`env/ocean.js` 中的海面（`Water.js`）和从水下看到的海面底面

## aialik-bay-panorama.jpg — 远处雪山与天空（海洋环境背景）

- **原图**：「Aialik Bay, Kenai Fjords National Park, Alaska.jpg」，Wikimedia Commons
  https://commons.wikimedia.org/wiki/File:Aialik_Bay,_Kenai_Fjords_National_Park,_Alaska.jpg
- **作者**：Rac80209（Own work），Hasselblad X-Pan 胶片全景，拍摄于 2013-08-25
- **授权**：CC BY-SA 4.0（https://creativecommons.org/licenses/by-sa/4.0/）
  需要署名；本文件（改动后的图片）同样以 CC BY-SA 4.0 发布。页面底部已注明出处。
- **下载日期**：2026-12-16（原图 15774×5584，14.7 MB，SHA-1 be9f7c219d969fa787c292ec566585d6efd1e1d1）
- **改动**（ffmpeg）：缩放到 4096 宽（Lanczos），只保留第 0–1040 行（海岸线在第 980 行，下方的近处海面裁掉）
  ```
  ffmpeg -i aialik.jpg -vf "scale=4096:-1:flags=lanczos,crop=4096:1040:0:0" -q:v 3 aialik-bay-panorama.jpg
  ```
- **用法**：`env/ocean.js` 的 `_buildBackdrop()`。照片是普通透视照片（不是 360°），
  按透视关系贴在跟随相机的背景球上，每 60° 一份、镜像/正向/镜像共 3 份拼成朝 -X 的半圈雪山，
  两端的山稍微变矮并隐入雾气；另一半没有山，只有天空和海平线；
  照片里的天空换成按行平均的天空色（去掉镜头暗角造成的接缝），照片顶边以上渐变到天顶。
  同一个背景也用来生成环境光照（PMREM）和海面倒影。
