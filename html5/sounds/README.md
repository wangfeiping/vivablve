# 音效来源

## humpback-call.ogg — 座头鲸叫声

- **来源**：NOAA Fisheries Video Gallery，「Humpback Whale Call」
  https://videos.fisheries.noaa.gov/detail/video/6403309443112/humpback-whale-call
- **录音说明**（原页面）：A humpback whale call recorded on February 1, 2026, during the
  Pacific Islands Science Center's Winter Hawaiian Islands Cetacean and Ecosystem Assessment Survey.
- **提取日期**：2026-12-16
- **原始文件**：页面视频 MP4（H.264 1280×720 + AAC 48 kHz 立体声，12.4 秒；画面为标题和声谱图）
- **处理**（ffmpeg）：
  - 只取音轨，截取 0–9.45 秒（9.41 秒之后是静音）
  - 立体声转单声道（两个声道相减后的残差只有 -91 dB，几乎完全相同）
  - 编码为 Ogg Vorbis，品质 q6，48 kHz
  - 没有改音量、降噪或做其他处理
  ```
  ffmpeg -i humpback-whale-call.mp4 -vn -t 9.45 -ac 1 -c:a libvorbis -q:a 6 humpback-call.ogg
  ```
- **内容**：两段叫声，约 1.5–3.4 秒和 7.3–9.2 秒，谐波到 7 kHz 左右。
  全程有约 800 Hz 的恒定音，1.3 kHz 附近还有一条较弱的（原录音中就有，可能来自调查船或仪器）。
  峰值约 -28.6 dBFS，比较轻，播放时可以提高音量。

### 授权

原页面写明：NOAA Fisheries 制作的视频在美国不受版权保护，可以不经许可使用，
条件是完整播放；视频中如有他人享有版权的片段，会在片尾注明，这些片段不得单独提取使用。
本视频没有片尾署名，录音出自 NOAA 自己的调查，应属美国联邦政府作品；
但本文件只提取并截取了音轨，与「完整播放」的条件不完全一致。

正式在游戏中使用前，建议向 NOAA Fisheries 确认。至少应在致谢中注明：

> Humpback whale call courtesy of NOAA Fisheries, Pacific Islands Fisheries Science Center.
