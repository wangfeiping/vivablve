// 网页与宿主应用之间的桥。各平台只要实现同一套 JSON 消息：
//   网页 → 应用   { id, method: 'game.save', params: {…} }
//   应用 → 网页   { id, result } 或 { id, error: '说明' }；主动通知 { event: 'commerce.changed', data }
//
// 安卓：androidx.webkit 的 WebMessageListener 注入 window.whaleHost（见 android/core 的 Bridge.kt）。
// iOS（以后）：WKScriptMessageHandler 取名 whaleHost，回应时调用 window.whaleHostReceive(json)。
// 普通浏览器：没有宿主，存档放在 localStorage，壁纸和商店不可用（便于在电脑上调试游戏）。
const android = window.whaleHost, ios = window.webkit?.messageHandlers?.whaleHost;
export const platform = android ? 'android' : ios ? 'ios' : 'browser';

const waiting = new Map(), listeners = new Map();
let seq = 0;

function receive(text) {
  const msg = JSON.parse(text);
  if (msg.event) { for (const fn of listeners.get(msg.event) ?? []) fn(msg.data); return; }
  const w = waiting.get(msg.id);
  if (!w) return;
  waiting.delete(msg.id);
  if (msg.error !== undefined) w.reject(new Error(msg.error)); else w.resolve(msg.result);
}
if (android) android.onmessage = (e) => receive(e.data);
if (ios) window.whaleHostReceive = receive;

const SAVE_KEY = 'whale-farm';
const browser = {
  'game.load': () => JSON.parse(localStorage.getItem(SAVE_KEY) ?? 'null'),
  'game.save': ({ state }) => localStorage.setItem(SAVE_KEY, JSON.stringify(state)),
  'commerce.perks': () => ({}),
  'commerce.claims': () => [],
  'commerce.catalog': () => ({ store: 'unavailable', products: [], ad: { available: false, left: 0 } }),
  'wallpaper.config': () => ({ scene: query.get('scene') ?? 'day' }),
  'stage.ready': () => null,
};
const query = new URLSearchParams(location.search);

export function call(method, params = {}) {
  if (platform === 'browser') {
    return new Promise((res) => {
      if (!browser[method]) throw new Error('请在手机应用里使用');
      res(browser[method](params));
    });
  }
  return new Promise((resolve, reject) => {
    const id = ++seq, text = JSON.stringify({ id, method, params });
    waiting.set(id, { resolve, reject });
    (android ?? ios).postMessage(text);
  });
}

export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, []);
  listeners.get(event).push(fn);
}
