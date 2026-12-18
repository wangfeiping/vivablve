// 运行：node --test html5/game/farm.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as F from './farm.js';

const H = 3600e3, T0 = 1.8e12;

test('离线补算：饥饿、产鱼有上限，成长不倒退', () => {
  const f = F.newFarm(T0);
  F.advance(f, T0 + 48 * H);
  const w = F.activeWhale(f);
  assert.equal(w.satiety, 0);
  assert.equal(f.food, F.RULES.foodCap);
  const g = w.growth;
  assert.ok(g > 4 && g < 30);
  F.advance(f, T0 + 96 * H);
  assert.equal(w.growth, g, '饿着不长');
});

test('一次补算与频繁补算结果接近', () => {
  const a = F.newFarm(T0), b = F.newFarm(T0);
  F.advance(a, T0 + 10 * H);
  for (let i = 1; i <= 3600; i++) F.advance(b, T0 + i * 10e3);
  assert.ok(Math.abs(F.activeWhale(a).growth - F.activeWhale(b).growth) < 0.05);
  assert.equal(a.food, b.food);
});

test('时间被调回过去：不变；再调回来只补实际经过的', () => {
  const f = F.newFarm(T0);
  F.advance(f, T0 - 100 * H);
  assert.equal(F.activeWhale(f).satiety, 60);
  assert.equal(f.food, 3);
});

test('会员：产鱼加倍，购买的鱼可以超过上限且不会被截掉', () => {
  const f = F.newFarm(T0);
  F.advance(f, T0 + 2 * H, { doubleFood: true });
  assert.equal(f.food, 3 + 8);
  assert.equal(F.claim(f, [{ id: 'a', food: 20 }, { id: 'a', food: 20 }]), 20);
  assert.equal(f.food, 31);
  F.advance(f, T0 + 20 * H);
  assert.equal(f.food, 31);
  assert.equal(F.claim(f, [{ id: 'a', food: 20 }]), 0);
});

test('投喂：分口结算，退出后补结算，失败退还', () => {
  let f = F.newFarm(T0);
  F.activeWhale(f).satiety = 0;
  assert.ok(F.feed(f));
  assert.ok(!F.feed(f), '同时只能放一群');
  F.bite(f, 0.4);
  assert.ok(Math.abs(F.activeWhale(f).satiety - 24) < 1e-9);
  f = F.restore(JSON.parse(JSON.stringify(f)), T0);
  assert.equal(f.pending, 0);
  assert.ok(Math.abs(F.activeWhale(f).satiety - 60) < 1e-9);
  assert.equal(f.food, 2);
  F.feed(f); F.cancelFeed(f);
  assert.equal(f.food, 2);
  f.food = 0;
  assert.ok(!F.feed(f));
});

test('三口（0.4 + 0.4 + 0.2）正好吃完', () => {
  const f = F.newFarm(T0);
  F.feed(f); F.bite(f, 0.4); F.bite(f, 0.4); F.bite(f, 0.2);
  assert.equal(f.pending, 0);
});

test('抚摸有间隔', () => {
  const f = F.newFarm(T0);
  assert.ok(F.pet(f, T0)); assert.ok(!F.pet(f, T0 + 1000)); assert.ok(F.pet(f, T0 + F.RULES.petEvery));
});

test('成年后才能领养，切换后原来的鲸鱼状态不变', () => {
  const f = F.newFarm(T0);
  assert.equal(F.adopt(f, '小二', T0), null);
  F.activeWhale(f).growth = F.ADULT;
  assert.equal(F.stageOf(F.activeWhale(f)).name, '成年鲸');
  assert.equal(F.sizeOf(F.activeWhale(f)), 1);
  const w = F.adopt(f, '小二', T0);
  assert.equal(f.active, w.id); assert.equal(F.sizeOf(w), 0.5);
  F.advance(f, T0 + 24 * H);
  assert.equal(f.whales[0].satiety, 60);
  assert.ok(F.choose(f, 1)); assert.ok(!F.choose(f, 99));
});

test('付费场景没有权益时退回免费场景', () => {
  assert.equal(F.allowedScene('night').id, 'day');
  assert.equal(F.allowedScene('night', { allScenes: true }).id, 'night');
  assert.equal(F.allowedScene('乱写').id, 'day');
});

test('坏存档重新开始', () => {
  assert.equal(F.restore(null, T0).food, 3);
  assert.equal(F.restore({ v: 9 }, T0).food, 3);
});
