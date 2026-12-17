// 实况照片（Apple Live Photo）：把画布录成 3 秒视频，取首帧做静态照片。
//
// 实况照片是一对文件，靠同一个内容标识符（UUID）配对：
//   JPEG：EXIF 的 Apple MakerNote 里 tag 0x11（ContentIdentifier）= UUID
//   MOV ：moov/meta 里 com.apple.quicktime.content.identifier = UUID，
//         另有一条定时元数据轨道，在静态照片对应的时刻放一个 com.apple.quicktime.still-image-time 样本（int8 -1）
// 视频用 WebCodecs 编码成 H.264（只能在安全上下文里用：https 或 localhost），MOV 在这里自己拼。
// 两个文件同名（.JPG / .MOV）一起导入“照片”（Mac 上拖进“照片”，或隔空投送到 iPhone），就是一张实况照片。
//
// 用法：
//   const rec = new LivePhotoRecorder(canvas, { seconds: 3, fps: 30 });
//   await rec.start();            // 检查编码器
//   每帧画完以后：rec.capture()   // 必须在渲染之后、同一帧里调用（WebGL 画布没有 preserveDrawingBuffer）
//   rec.done 为 true 后：const { jpeg, mov, name } = await rec.finish();

// 视频最大尺寸：iPhone 实况照片的视频长边约 1440；更大的画面软件编码（多数 Linux / Windows 电脑）跟不上 30 帧/秒
const MAX_W = 1440, MAX_AREA = 1440 * 1080;
const TIMESCALE = 600;

export const liveSupported = () => typeof VideoEncoder === 'function' && typeof VideoFrame === 'function';

export class LivePhotoRecorder {
  constructor(source, { seconds = 3, fps = 30 } = {}) {
    this.source = source;
    this.seconds = seconds;
    this.fps = fps;
    this.chunks = [];            // { data, ts（微秒）, key }
    this.done = false;
    this.error = null;
  }

  async start() {
    if (!liveSupported()) throw new Error(window.isSecureContext ? '这个浏览器不支持 WebCodecs 视频编码' : '视频编码需要 https 或 localhost 打开页面');
    const sw = this.source.width, sh = this.source.height;
    const s = Math.min(1, MAX_W / Math.max(sw, sh), Math.sqrt(MAX_AREA / (sw * sh)));
    this.w = Math.max(2, Math.round(sw * s / 2) * 2);
    this.h = Math.max(2, Math.round(sh * s / 2) * 2);
    this.cap = document.createElement('canvas');
    this.cap.width = this.w; this.cap.height = this.h;
    this.ctx = this.cap.getContext('2d');
    this.ctx.imageSmoothingQuality = 'high';
    let config = null;
    for (const codec of ['avc1.640028', 'avc1.4d0028', 'avc1.42e028']) {   // High / Main / Baseline，level 4.0
      const c = { codec, width: this.w, height: this.h, bitrate: 12e6, framerate: this.fps,
        avc: { format: 'avc' }, latencyMode: 'realtime' };   // realtime：编码器优先跟上帧率
      try { if ((await VideoEncoder.isConfigSupported(c)).supported) { config = c; break; } } catch { /* 试下一个 */ }
    }
    if (!config) throw new Error('这个浏览器不能编码 H.264 视频');
    this.encoder = new VideoEncoder({
      output: (chunk, meta) => {
        if (meta?.decoderConfig?.description && !this.avcC) this.avcC = copyBytes(meta.decoderConfig.description);
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        this.chunks.push({ data, ts: chunk.timestamp, key: chunk.type === 'key' });
      },
      error: (e) => { this.error = e; this.done = true; },
    });
    this.encoder.configure(config);
    this.date = new Date();
    this.t0 = null;
    this.n = 0;
    this.renders = 0;            // 录制期间页面渲染的帧数（看页面本身的帧率）
    this.dropped = 0;            // 编码跟不上丢掉的帧
  }

  // 每帧渲染后调用；按 fps 取帧，录满 seconds 秒后 done = true
  capture() {
    if (this.done || !this.encoder) return;
    const now = performance.now();
    if (this.t0 === null) this.t0 = now;
    const t = (now - this.t0) / 1000;
    if (t >= this.seconds) { this.done = true; return; }
    this.renders++;
    if (t + 0.25 / this.fps < this.n / this.fps) return;           // 还没到下一帧的时间
    this.ctx.drawImage(this.source, 0, 0, this.w, this.h);
    if (this.n === 0) this.still = new Promise((res) => this.cap.toBlob(res, 'image/jpeg', 0.92));
    if (this.n > 0 && this.encoder.encodeQueueSize > 30) { this.n++; this.dropped++; return; }   // 编码跟不上：丢这一帧
    const frame = new VideoFrame(this.cap, { timestamp: Math.round(t * 1e6) });
    this.encoder.encode(frame, { keyFrame: this.n === 0 });
    frame.close();
    this.n++;
  }

  cancel() {
    this.done = true;
    try { this.encoder?.close(); } catch { /* 已关闭 */ }
  }

  async finish() {
    if (this.error) throw this.error;
    await this.encoder.flush();
    this.encoder.close();
    if (!this.chunks.length || !this.avcC) throw new Error('没有录到视频');
    const id = crypto.randomUUID().toUpperCase();
    const still = await this.still;
    const jpeg = new Blob([addExif(new Uint8Array(await still.arrayBuffer()), id, this.date)], { type: 'image/jpeg' });
    const mov = new Blob([buildMov(this, id)], { type: 'video/quicktime' });
    const p = (v) => String(v).padStart(2, '0'), d = this.date;
    const name = `WHALE_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    const stats = { frames: this.chunks.length, fps: this.chunks.length / this.seconds, renderFps: this.renders / this.seconds, dropped: this.dropped, w: this.w, h: this.h };
    return { jpeg, mov, name, id, stats };
  }
}

function copyBytes(buf) {
  if (buf instanceof ArrayBuffer) return new Uint8Array(buf.slice(0));
  return new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}

// ------------------------------------------------------------ 字节拼接
class Bytes {
  constructor() { this.parts = []; this.length = 0; }
  bytes(a) { a = a instanceof Uint8Array ? a : new Uint8Array(a); this.parts.push(a); this.length += a.length; return this; }
  u8(v) { return this.bytes([v & 255]); }
  u16(v) { return this.bytes([(v >>> 8) & 255, v & 255]); }
  u32(v) { return this.bytes([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]); }
  str(s) { return this.bytes(new TextEncoder().encode(s)); }
  zeros(n) { return this.bytes(new Uint8Array(n)); }
  out() {
    const r = new Uint8Array(this.length);
    let o = 0;
    for (const p of this.parts) { r.set(p, o); o += p.length; }
    return r;
  }
}
const bytes = (fn) => { const b = new Bytes(); fn(b); return b.out(); };
// box：type 4 个字符（或 4 字节数字），内容是若干字节数组 / 函数
function box(type, ...content) {
  const body = new Bytes();
  for (const c of content) {
    if (typeof c === 'function') c(body);
    else body.bytes(c);
  }
  return bytes((b) => {
    b.u32(8 + body.length);
    if (typeof type === 'number') b.u32(type); else b.str(type);
    b.bytes(body.out());
  });
}
const full = (version, flags) => (b) => b.u8(version).u8(flags >>> 16).u8(flags >>> 8).u8(flags);
const MATRIX = (b) => { for (const v of [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000]) b.u32(v); };

// ------------------------------------------------------------ MOV
function buildMov(rec, id) {
  const { chunks, w, h, avcC } = rec;
  const ticks = chunks.map((c) => Math.round(c.ts * TIMESCALE / 1e6));
  const dur = chunks.map((_, i) => i + 1 < chunks.length ? Math.max(1, ticks[i + 1] - ticks[i]) : Math.round(TIMESCALE / rec.fps));
  const videoDur = dur.reduce((a, b) => a + b, 0);
  const now = Math.floor(rec.date.getTime() / 1000) + 2082844800;   // 1904-01-01 起的秒数

  // mdat：视频帧，然后是 still-image-time 元数据样本（box：本地键 1，int8 -1）
  const ftyp = box('ftyp', (b) => b.str('qt  ').u32(0).str('qt  '));
  const metaSample = bytes((b) => b.u32(9).u32(1).u8(0xff));
  const dataSize = chunks.reduce((a, c) => a + c.data.length, 0) + metaSample.length;
  const videoOff = ftyp.length + 8, metaOff = videoOff + dataSize - metaSample.length;
  const mdatHead = bytes((b) => b.u32(8 + dataSize).str('mdat'));

  const mvhd = box('mvhd', full(0, 0), (b) => {
    b.u32(now).u32(now).u32(TIMESCALE).u32(videoDur).u32(0x10000).u16(0x100).zeros(10);
    MATRIX(b);
    b.zeros(24).u32(3);
  });
  const tkhd = (trackId, flags, width, height) => box('tkhd', full(0, flags), (b) => {
    b.u32(now).u32(now).u32(trackId).u32(0).u32(videoDur).zeros(8).u16(0).u16(0).u16(0).u16(0);
    MATRIX(b);
    b.u32(width << 16).u32(height << 16);
  });
  const mdhd = (d) => box('mdhd', full(0, 0), (b) => b.u32(now).u32(now).u32(TIMESCALE).u32(d).u16(0x55c4).u16(0));
  const hdlr = (ctype, sub) => box('hdlr', full(0, 0), (b) => b.str(ctype).str(sub).zeros(12).u8(0));
  const dinf = box('dinf', box('dref', full(0, 0), (b) => b.u32(1), box('alis', full(0, 1))));
  const stbl = (stsd, durs, sizes, offset, keys) => box('stbl', stsd,
    box('stts', full(0, 0), (b) => {
      const runs = [];
      for (const d of durs) { if (runs.length && runs.at(-1)[1] === d) runs.at(-1)[0]++; else runs.push([1, d]); }
      b.u32(runs.length);
      for (const [n, d] of runs) b.u32(n).u32(d);
    }),
    ...(keys ? [box('stss', full(0, 0), (b) => { b.u32(keys.length); for (const k of keys) b.u32(k); })] : []),
    box('stsc', full(0, 0), (b) => b.u32(1).u32(1).u32(sizes.length).u32(1)),
    box('stsz', full(0, 0), (b) => { b.u32(0).u32(sizes.length); for (const s of sizes) b.u32(s); }),
    box('stco', full(0, 0), (b) => b.u32(1).u32(offset)));

  // 视频轨道
  const avc1 = box('avc1', (b) => {
    b.zeros(6).u16(1);                                   // 保留、数据引用索引
    b.u16(0).u16(0).u32(0).u32(0).u32(512);              // 版本、修订、厂商、时间质量、空间质量
    b.u16(w).u16(h).u32(0x480000).u32(0x480000).u32(0).u16(1);
    const name = new Uint8Array(32); const s = new TextEncoder().encode('H.264'); name[0] = s.length; name.set(s, 1);
    b.bytes(name).u16(24).u16(0xffff);
  }, box('avcC', avcC), box('colr', (b) => b.str('nclc').u16(1).u16(1).u16(1)));
  const keys = chunks.map((c, i) => c.key ? i + 1 : 0).filter(Boolean);
  const videoTrak = box('trak', tkhd(1, 3, w, h), box('mdia', mdhd(videoDur), hdlr('mhlr', 'vide'),
    box('minf', box('vmhd', full(0, 1), (b) => b.u16(0x40).u16(0x8000).u16(0x8000).u16(0x8000)), dinf,
      stbl(box('stsd', full(0, 0), (b) => b.u32(1), avc1), dur, chunks.map((c) => c.data.length), videoOff, keys))));

  // 元数据轨道：mebx 样本描述，本地键 1 = mdta:com.apple.quicktime.still-image-time，类型 int8（众所周知类型 65）
  const mebx = box('mebx', (b) => b.zeros(6).u16(1),
    box('keys', box(1, box('keyd', (b) => b.str('mdta').str('com.apple.quicktime.still-image-time')),
      box('dtyp', (b) => b.u32(0).u32(65)))));
  const stillDur = dur[0];
  const metaTrak = box('trak', tkhd(2, 3, 0, 0), box('mdia', mdhd(stillDur), hdlr('mhlr', 'meta'),
    box('minf', box('gmhd', box('gmin', full(0, 0), (b) => b.u16(0x40).u16(0x8000).u16(0x8000).u16(0x8000).u16(0).u16(0))), dinf,
      stbl(box('stsd', full(0, 0), (b) => b.u32(1), mebx), [stillDur], [metaSample.length], metaOff, null))));

  // 影片元数据：内容标识符、拍摄时间
  const items = [['com.apple.quicktime.content.identifier', id], ['com.apple.quicktime.creationdate', isoLocal(rec.date)]];
  const meta = box('meta', hdlr('\0\0\0\0', 'mdta'),
    box('keys', full(0, 0), (b) => { b.u32(items.length); for (const [k] of items) b.bytes(box('mdta', (x) => x.str(k))); }),
    box('ilst', ...items.map(([, v], i) => box(i + 1, box('data', (b) => b.u32(1).u32(0).str(v))))));

  const moov = box('moov', mvhd, videoTrak, metaTrak, meta);
  return new Blob([ftyp, mdatHead, ...chunks.map((c) => c.data), metaSample, moov]);
}

function isoLocal(d) {
  const p = (v) => String(Math.abs(v)).padStart(2, '0'), off = -d.getTimezoneOffset();
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` +
    `${off >= 0 ? '+' : '-'}${p(Math.floor(Math.abs(off) / 60))}${p(Math.abs(off) % 60)}`;
}

// ------------------------------------------------------------ JPEG：EXIF（拍摄时间 + Apple MakerNote 的 ContentIdentifier）
function addExif(jpeg, id, date) {
  const p = (v) => String(Math.abs(v)).padStart(2, '0'), off = -date.getTimezoneOffset();
  const dt = `${date.getFullYear()}:${p(date.getMonth() + 1)}:${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}\0`;
  const tz = `${off >= 0 ? '+' : '-'}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}\0`;
  // MakerNote：'Apple iOS\0' 00 01 'MM'，然后是 IFD；偏移量从 MakerNote 开头算
  const idStr = id + '\0';
  const maker = bytes((b) => {
    b.str('Apple iOS\0').u16(1).str('MM');
    b.u16(1).u16(0x0011).u16(2).u32(idStr.length).u32(14 + 2 + 12 + 4);
    b.u32(0).str(idStr);
  });
  // TIFF（大端），IFD0：Orientation、ExifIFD 指针；Exif IFD：DateTimeOriginal、OffsetTimeOriginal、MakerNote
  const ifd0At = 8, ifd0Len = 2 + 2 * 12 + 4;
  const exifAt = ifd0At + ifd0Len, exifLen = 2 + 3 * 12 + 4;
  const dtAt = exifAt + exifLen, tzAt = dtAt + dt.length, makerAt = tzAt + tz.length;
  const tiff = bytes((b) => {
    b.str('MM').u16(42).u32(ifd0At);
    b.u16(2);
    b.u16(0x0112).u16(3).u32(1).u16(1).u16(0);
    b.u16(0x8769).u16(4).u32(1).u32(exifAt);
    b.u32(0);
    b.u16(3);
    b.u16(0x9003).u16(2).u32(dt.length).u32(dtAt);
    b.u16(0x9011).u16(2).u32(tz.length).u32(tzAt);
    b.u16(0x927c).u16(7).u32(maker.length).u32(makerAt);
    b.u32(0);
    b.str(dt).str(tz).bytes(maker);
  });
  const app1 = bytes((b) => b.u16(0xffe1).u16(2 + 6 + tiff.length).str('Exif\0\0').bytes(tiff));
  // 去掉画布编码器写的 JFIF APP0，把 EXIF 放在 SOI 后面
  let i = 2;
  if (jpeg[i] === 0xff && jpeg[i + 1] === 0xe0) i += 2 + (jpeg[i + 2] << 8 | jpeg[i + 3]);
  return new Blob([jpeg.subarray(0, 2), app1, jpeg.subarray(i)]);
}

// ------------------------------------------------------------ .pvt 包（打成 zip 下载）
// Mac 上隔空投送实况照片时用的是 .pvt 包：一个目录，里面是照片、视频和 metadata.plist
// （只有 PFVideoComplementMetadataVersionKey = "1"，与 makelive 工具写的相同）。配对仍然靠两个文件里的内容标识符，
// 这个包让两个文件作为一项来传、来导入。浏览器不能下载目录，所以打成不压缩的 zip，解压后得到 NAME.pvt
const PVT_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>PFVideoComplementMetadataVersionKey</key>
	<string>1</string>
</dict>
</plist>
`;

export async function makePvtZip(name, jpeg, mov) {
  const files = [
    [`${name}.pvt/${name}.JPG`, new Uint8Array(await jpeg.arrayBuffer())],
    [`${name}.pvt/${name}.MOV`, new Uint8Array(await mov.arrayBuffer())],
    [`${name}.pvt/metadata.plist`, new TextEncoder().encode(PVT_PLIST)],
  ];
  return zipStore(files, new Date());
}

let crcTable = null;
function crc32(a) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
  }
  let c = 0xffffffff;
  for (let i = 0; i < a.length; i++) c = crcTable[(c ^ a[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// 不压缩（store）的 zip；小端
function zipStore(files, date) {
  const le = (b, v, n) => { for (let i = 0; i < n; i++) b.u8(v >>> (8 * i)); return b; };
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const parts = [], central = new Bytes();
  let off = 0;
  for (const [path, data] of files) {
    const nm = new TextEncoder().encode(path), crc = crc32(data);
    const common = (b) => { le(b, 20, 2); le(b, 0x0800, 2); le(b, 0, 2); le(b, time, 2); le(b, day, 2); le(b, crc, 4); le(b, data.length, 4); le(b, data.length, 4); le(b, nm.length, 2); le(b, 0, 2); };
    const head = bytes((b) => { le(b, 0x04034b50, 4); common(b); b.bytes(nm); });
    parts.push(head, data);
    le(central, 0x02014b50, 4); le(central, 0x031e, 2); common(central);
    le(central, 0, 2); le(central, 0, 2); le(central, 0, 2); le(central, 0o100644 << 16, 4); le(central, off, 4); central.bytes(nm);
    off += head.length + data.length;
  }
  const cd = central.out();
  const end = bytes((b) => { le(b, 0x06054b50, 4); le(b, 0, 2); le(b, 0, 2); le(b, files.length, 2); le(b, files.length, 2); le(b, cd.length, 4); le(b, off, 4); le(b, 0, 2); });
  return new Blob([...parts, cd, end], { type: 'application/zip' });
}
