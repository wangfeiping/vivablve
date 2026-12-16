// 一天 24 小时的太阳、月亮与光照参数。
//
// 地点取背景照片的拍摄地：阿拉斯加 Aialik Bay（北纬 59.9°）。日期为 8 月下旬（太阳赤纬 +10.5°），
// 取自原先的背景照片（2013-08-25）；现在的照片（textures/README.md）摄于 6 月初，日期没有跟着改，
// 因为 6 月初午夜太阳只在地平线下约 7°，夜里天不会完全黑。
// 这一天日出约 4:45、日落约 19:15，午夜太阳在地平线下约 19.6°（天能完全黑下来）。
// 时间是当地太阳时（12:00 太阳最高）。月亮按满月处理：与太阳相差 12 小时、赤纬 -12°，
// 日落前后升起，午夜最高（约 18°），日出前后落下。
//
// 世界坐标里的“北”选在这样的方向：DEFAULT_HOUR（下午约 16:16）时太阳正好在原来固定的位置
// （高度角 22°、ocean.js 里的方位角 215°），所以默认时刻的画面和加入昼夜变化之前一样。
//
// 所有亮度都是相对于默认时刻（白天）的比例：白天 = 1。
// 夜里画面整体要暗得多，相机（人眼）会适应一部分：曝光按 adapt 放大，见 lightState()。
import * as THREE from 'three';

const LAT = 59.9, SUN_DEC = 10.5, MOON_DEC = -12;
const DEG = Math.PI / 180;
const sinL = Math.sin(LAT * DEG), cosL = Math.cos(LAT * DEG);

// 时角 h、赤纬 dec（度）→ 高度角 el、方位角 az（度，从北顺时针）
function horizontal(h, dec) {
  const H = h * DEG, d = dec * DEG;
  const el = Math.asin(sinL * Math.sin(d) + cosL * Math.cos(d) * Math.cos(H)) / DEG;
  const az = (Math.atan2(Math.sin(H), Math.cos(H) * sinL - Math.tan(d) * cosL) / DEG + 180 + 360) % 360;
  return { el, az };
}

// 默认时刻：下午太阳高度角 22° 的那一刻
const H0 = Math.acos((Math.sin(22 * DEG) - sinL * Math.sin(SUN_DEC * DEG)) / (cosL * Math.cos(SUN_DEC * DEG))) / DEG;
export const DEFAULT_HOUR = 12 + H0 / 15;
const NORTH_THETA = 215 + horizontal(H0, SUN_DEC).az;     // setFromSphericalCoords 的 θ：北方

function toWorld({ el, az }, out) {
  return out.setFromSphericalCoords(1, (90 - el) * DEG, (NORTH_THETA - az) * DEG);
}

// 按太阳高度角（度）在若干关键点之间插值
function stops(table, s) {
  if (s <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    const [s1, v1] = table[i];
    if (s <= s1) {
      const [s0, v0] = table[i - 1], k = (s - s0) / (s1 - s0);
      return Array.isArray(v0) ? v0.map((x, j) => x + (v1[j] - x) * k) : v0 + (v1 - v0) * k;
    }
  }
  return table[table.length - 1][1];
}
const smooth = THREE.MathUtils.smoothstep;

// 阳光颜色：太阳越低，穿过的大气越厚，越黄、越红（显示颜色，sRGB）
const SUN_COLOR = [[-2, [1.0, 0.42, 0.2]], [0, [1.0, 0.45, 0.22]], [4, [1.0, 0.68, 0.42]],
  [10, [1.0, 0.85, 0.68]], [20, [1.0, 0.945, 0.871]]];          // 20° 以上 = 0xfff1de（原来的阳光颜色）
// 天空亮度（对数插值）：白天 1，日落时约四成，民用晨昏蒙影结束（-6°）约 5%，夜里只剩千分之几
const SKY_LOG = [[-18, Math.log(0.0035)], [-12, Math.log(0.006)], [-8, Math.log(0.022)], [-4, Math.log(0.1)],
  [0, Math.log(0.4)], [8, Math.log(0.8)], [20, 0]];
// 照片里的山和海的色调（相对白天的倍数）：日落时偏暖（山头的“高山辉”），蓝调时刻偏紫蓝，夜里偏蓝
const TINT_LAND = [[-18, [0.4, 0.52, 1.0]], [-8, [0.45, 0.56, 1.0]], [-3, [0.66, 0.6, 0.95]], [0, [1.0, 0.62, 0.52]],
  [4, [1.0, 0.78, 0.62]], [10, [1.0, 0.92, 0.84]], [20, [1, 1, 1]]];
// 天空的色调（太阳附近地平线的暖色另外由 glow 加上）
const TINT_SKY = [[-18, [0.36, 0.5, 1.0]], [-6, [0.46, 0.56, 1.0]], [-1, [0.82, 0.68, 0.84]], [6, [1.0, 0.88, 0.78]], [20, [1, 1, 1]]];
// 夜里人眼看颜色变淡（去饱和）
const DESAT = [[-18, 0.72], [-6, 0.5], [0, 0.12], [6, 0]];
// 太阳一侧地平线上的霞光（相对天空亮度）
const GLOW = [[-14, [0, 0, 0]], [-8, [0.5, 0.14, 0.06]], [-3, [2.2, 0.65, 0.16]], [1, [3.2, 1.15, 0.28]],
  [8, [1.5, 0.75, 0.25]], [16, [0, 0, 0]]];

const MOON_COLOR = new THREE.Color().setRGB(0.62, 0.72, 1.0, THREE.SRGBColorSpace);
const _c = new THREE.Color();

// 某一时刻（0–24 小时）的光照。out 可重复使用，避免每帧分配。
export function lightState(hour, out = {}) {
  const h = 15 * (hour - 12);
  const sun = horizontal(h, SUN_DEC), moon = horizontal(h + 180, MOON_DEC);
  out.hour = ((hour % 24) + 24) % 24;
  out.sunEl = sun.el; out.moonEl = moon.el;
  out.sunDir = toWorld(sun, out.sunDir ?? new THREE.Vector3());
  out.moonDir = toWorld(moon, out.moonDir ?? new THREE.Vector3());
  const s = sun.el;

  // 太阳：日轮没入地平线时逐渐消失；太阳很低时阳光变弱变红
  out.sunVis = smooth(s, -1.2, 2.5);
  out.sunColor = (out.sunColor ?? new THREE.Color()).setRGB(...stops(SUN_COLOR, s), THREE.SRGBColorSpace);
  out.sunI = out.sunVis * THREE.MathUtils.lerp(0.35, 1, smooth(s, 0, 20));       // 相对白天（4.0）的倍数
  out.sunDisc = out.sunVis * THREE.MathUtils.lerp(0.08, 1, smooth(s, 0, 15));     // 天上日轮的亮度：落日暗下来，看起来是橙红色
  // 月光：满月，约为白天阳光的 2.5%（人眼适应后看起来没那么暗），天亮以后不算
  out.moonVis = smooth(moon.el, -1, 4);
  out.moonColor = (out.moonColor ?? new THREE.Color()).copy(MOON_COLOR);
  out.moonI = 0.025 * out.moonVis * (1 - smooth(s, -6, 0)) * THREE.MathUtils.lerp(0.5, 1, smooth(moon.el, 0, 12));

  // 天空亮度：太阳 + 月光照亮的天空
  out.skyK = Math.exp(stops(SKY_LOG, s)) + 0.003 * out.moonVis;
  out.tintLand = (out.tintLand ?? new THREE.Color()).setRGB(...stops(TINT_LAND, s));
  out.tintSky = (out.tintSky ?? new THREE.Color()).setRGB(...stops(TINT_SKY, s));
  out.desat = stops(DESAT, s);
  out.glow = (out.glow ?? new THREE.Color()).setRGB(...stops(GLOW, s));
  out.stars = 1 - smooth(out.skyK, 0.006, 0.05);
  // 夜里的补光（加在场景的半球光上）：天黑后只靠天空光，鲸鱼背光的一面会完全变成黑影，
  // 人眼在夜里其实还能看出轮廓，所以补一点偏蓝的环境光
  out.fill = 0.1 * (1 - smooth(s, -10, 0));

  // 主光：太阳和月亮共用一盏平行光（以及它的阴影），取较亮的那个
  const useSun = out.sunI >= out.moonI;
  out.keyDir = (out.keyDir ?? new THREE.Vector3()).copy(useSun ? out.sunDir : out.moonDir);
  out.keyColor = (out.keyColor ?? new THREE.Color()).copy(useSun ? out.sunColor : out.moonColor);
  out.keyI = useSun ? out.sunI : out.moonI;
  out.keyIsSun = useSun;
  // 环境（天空）光的颜色倍数：天空亮度 × 色调，去饱和后的近似
  _c.copy(out.tintLand).lerp(out.tintSky, 0.5);
  out.ambient = (out.ambient ?? new THREE.Color()).copy(_c).multiplyScalar(out.skyK);
  // 人眼/相机适应：天越暗曝光放得越大，但不完全补偿（夜里仍然比白天暗得多）
  out.adapt = THREE.MathUtils.clamp(Math.pow(out.skyK, -0.6), 1, 14);
  return out;
}

export function formatHour(hour) {
  const m = Math.round((((hour % 24) + 24) % 24) * 60) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
