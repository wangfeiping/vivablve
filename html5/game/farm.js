// 养殖规则：纯数据和纯函数，不碰画面、网络和平台接口，各平台共用（测试见 farm.test.mjs）。
// 所有时间都是毫秒时间戳；应用关着的时候，下次打开由 advance() 一次补算。
const HOUR = 3600e3;

// 以后增加鲸鱼种类：在这里登记，并给 whale.html 准备对应的模型
export const SPECIES = { humpback: { name: '座头鲸' } };

export const RULES = {
  satietyPerHour: 100 / 24,      // 吃饱后 24 小时饿光
  moodPerHour: 100 / 48,         // 心情 48 小时降完；饿着（饱食 < 20）时降得快一倍
  foodEvery: 0.5 * HOUR, foodCap: 10,
  feedSatiety: 60, feedGrowth: 2, // 吃完一整群鱼的收益
  petMood: 8, petEvery: 20e3,
  songMood: 12, songEvery: 60e3,
  maxOffline: 30 * 24 * HOUR,
};
// 成长值 → 阶段。照料得好约每小时长 1 点，约一周成年
export const STAGES = [
  { at: 0, name: '幼鲸' }, { at: 24, name: '少年鲸' }, { at: 72, name: '青年鲸' }, { at: 168, name: '成年鲸' },
];
export const ADULT = STAGES.at(-1).at;

// 场景：hour 是 env/daylight.js 的当地太阳时（null = 默认下午，'clock' = 跟随手机时间），lamp = 明亮的水下灯光
export const SCENES = [
  { id: 'day', name: '午后海湾', hour: null, lamp: false, free: true },
  { id: 'lagoon', name: '碧蓝浅海', hour: null, lamp: true, free: true },
  { id: 'dusk', name: '落日高山辉', hour: 18.6, lamp: false, free: false },
  { id: 'night', name: '满月星空', hour: 0, lamp: false, free: false },
  { id: 'clock', name: '随真实时间', hour: 'clock', lamp: false, free: false },
];
export function allowedScene(id, perks = {}) {
  const s = SCENES.find((x) => x.id === id) ?? SCENES[0];
  return s.free || perks.allScenes ? s : SCENES[0];
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const newWhale = (id, name, now) => ({ id, species: 'humpback', name, growth: 0, satiety: 60, mood: 70, born: now, petAt: 0, songAt: 0 });
export function newFarm(now) {
  return { v: 1, t: now, whales: [newWhale(1, '小浪', now)], active: 1, food: 3, foodAcc: 0, pending: 0, scene: 'day', sound: true, claimed: [] };
}
export const activeWhale = (f) => f.whales.find((w) => w.id === f.active) ?? f.whales[0];
export const stageOf = (w) => STAGES.findLast((s) => w.growth >= s.at) ?? STAGES[0];
export const nextStage = (w) => STAGES.find((s) => w.growth < s.at) ?? null;
// 体型：幼鲸约为成年的一半
export const sizeOf = (w) => 0.5 + 0.5 * Math.sqrt(clamp(w.growth / ADULT, 0, 1));

// 读取存档：没有存档、或格式不认识时重新开始
export function restore(saved, now) {
  if (saved?.v !== 1 || !Array.isArray(saved.whales) || !saved.whales.length) return newFarm(now);
  const f = { ...newFarm(now), ...saved };
  if (f.pending > 0) bite(f, f.pending);          // 上次还没看完捕食就退出了：剩下的鱼算吃掉
  return f;
}

// 推进到 now。只有正在照看的这头鲸鱼会饿、会长；其他的在深海漫游，状态不变
export function advance(f, now, perks = {}) {
  let left = clamp(now - f.t, 0, RULES.maxOffline);
  f.t = now;                                      // 手机时间被调回过去：不倒扣，也不补
  const w = activeWhale(f), every = RULES.foodEvery / (perks.doubleFood ? 2 : 1), cap = RULES.foodCap * (perks.doubleFood ? 2 : 1);
  if (f.food < cap) {
    f.foodAcc += left / every;
    const n = Math.min(Math.floor(f.foodAcc), cap - f.food);
    f.food += n;
    f.foodAcc = f.food >= cap ? 0 : f.foodAcc - n;
  }
  while (left > 0) {                              // 分段积分：离线很久时饱食、心情和成长互相影响
    const dt = Math.min(left, HOUR / 6), h = dt / HOUR;
    left -= dt;
    if (w.satiety > 0) w.growth += h * (0.3 + 0.7 * w.satiety / 100) * (0.7 + 0.6 * w.mood / 100);
    w.mood = Math.max(0, w.mood - h * RULES.moodPerHour * (w.satiety < 20 ? 2 : 1));
    w.satiety = Math.max(0, w.satiety - h * RULES.satietyPerHour);
  }
  return f;
}

// 放一群鱼：先扣一份，鲸鱼每冲一口 bite() 按比例结算
export function feed(f) {
  if (f.food < 1 || f.pending > 0) return false;
  f.food -= 1; f.pending = 1;
  return true;
}
export function cancelFeed(f) { if (f.pending > 0) { f.food += 1; f.pending = 0; } }
export function bite(f, part) {
  const w = activeWhale(f), k = Math.min(part, f.pending);
  f.pending = f.pending - k < 1e-3 ? 0 : f.pending - k;
  w.satiety = clamp(w.satiety + RULES.feedSatiety * k, 0, 100);
  w.growth += RULES.feedGrowth * k;
}

function cheer(f, now, key, every, gain) {
  const w = activeWhale(f);
  if (now - w[key] >= 0 && now - w[key] < every) return false;
  w[key] = now; w.mood = clamp(w.mood + gain, 0, 100);
  return true;
}
export const pet = (f, now) => cheer(f, now, 'petAt', RULES.petEvery, RULES.petMood);
export const sing = (f, now) => cheer(f, now, 'songAt', RULES.songEvery, RULES.songMood);

export function rename(f, name) {
  const s = String(name).trim().slice(0, 12);
  if (s) activeWhale(f).name = s;
}

// 所有鲸鱼都成年以后可以再领养一头
export const canAdopt = (f) => f.whales.every((w) => w.growth >= ADULT);
export function adopt(f, name, now) {
  if (!canAdopt(f) || f.pending > 0) return null;
  const w = newWhale(Math.max(...f.whales.map((x) => x.id)) + 1, name, now);
  f.whales.push(w); f.active = w.id;
  return w;
}
export function choose(f, id) {
  if (f.pending > 0 || !f.whales.some((w) => w.id === id)) return false;
  f.active = id;
  return true;
}

// 商业系统发放的奖励 [{ id, food }]：记下已领过的编号，领取后还没来得及回执就退出也不会重复发
export function claim(f, grants) {
  let food = 0;
  for (const g of grants) {
    if (f.claimed.includes(g.id)) continue;
    f.claimed.push(g.id); f.food += g.food; food += g.food;
  }
  f.claimed = f.claimed.slice(-200);
  return food;
}
