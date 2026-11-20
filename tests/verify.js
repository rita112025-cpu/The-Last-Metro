/*
 * Node verification: node tests/verify.js
 *  1. BFS proves every level has a winning action sequence, then replays it.
 *  2. Collision / swap / off-track / wrong-platform / derail rules.
 *  3. Undo and restart.
 */
'use strict';
const assert = require('assert');
const path = require('path');
const E = require(path.join(__dirname, '..', 'js', 'engine.js'));
const LEVELS = require(path.join(__dirname, '..', 'js', 'levels.js'));

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

const keyOf = (s) => JSON.stringify([s.switches, s.trains.map((t) => [t.r, t.c, t.from, t.arrived])]);

/** Breadth-first search over actions ("wait" or toggle a switch). */
function solve(def, maxTurns = 60) {
  const { layout, initial } = E.parseLevel(def);
  const actions = ['wait', ...layout.switchIds];
  const seen = new Set([keyOf(initial)]);
  let frontier = [{ state: initial, seq: [] }];
  for (let depth = 0; depth < maxTurns && frontier.length; depth++) {
    const nextFrontier = [];
    for (const { state, seq } of frontier) {
      for (const a of actions) {
        const s = a === 'wait' ? E.advance(layout, state) : E.toggle(layout, state, a);
        if (s.status === 'won') return [...seq, a];
        if (s.status !== 'playing') continue;
        const k = keyOf(s);
        if (seen.has(k)) continue;
        seen.add(k);
        nextFrontier.push({ state: s, seq: [...seq, a] });
      }
    }
    frontier = nextFrontier;
  }
  return null;
}

function play(def, seq) {
  const g = E.createGame(def);
  seq.forEach((a) => (a === 'wait' ? g.step() : g.toggle(a)));
  return g;
}

const failTypes = (g) => g.state.failures.map((f) => f.type).sort();

console.log('1. 每關都有可通關的操作序列');
LEVELS.forEach((def) => {
  test(def.name, () => {
    const seq = solve(def);
    assert.ok(seq, 'no solution found');
    assert.strictEqual(play(def, seq).state.status, 'won');
    console.log(`        最短解 ${seq.length} 步：${seq.map((a) => (a === 'wait' ? '前進' : `切${a}`)).join(' → ')}`);
    const idle = E.createGame(def);
    for (let i = 0; i < 60 && idle.state.status === 'playing'; i++) idle.step();
    assert.strictEqual(idle.state.status, 'lost', 'level must not be winnable without switching');
  });
});

console.log('2. 失敗判定');
test('兩車同時進入同一格 → 撞車', () => {
  const g = E.createGame({
    map: ['.a.', 'bmB', '...', 'A..'],
    junctions: { m: 'NE WE' },
    platforms: { A: 'N', B: 'W' },
    trains: { a: 'S', b: 'E' },
  });
  g.step();
  assert.strictEqual(g.state.status, 'lost');
  assert.deepStrictEqual(failTypes(g), ['collision']);
  assert.deepStrictEqual([...g.state.failures[0].trains].sort(), ['A', 'B']);
});

test('對向交換位置 → 對撞', () => {
  const g = E.createGame({ map: ['a--b', 'A..B'], platforms: { A: 'N', B: 'N' }, trains: { a: 'E', b: 'W' } });
  g.step();
  assert.strictEqual(g.state.status, 'playing');
  g.step();
  assert.deepStrictEqual(failTypes(g), ['swap']);
});

test('奇數距離對向行駛 → 同格撞車', () => {
  const g = E.createGame({ map: ['a-b', 'A.B'], platforms: { A: 'N', B: 'N' }, trains: { a: 'E', b: 'W' } });
  g.step();
  assert.deepStrictEqual(failTypes(g), ['collision']);
});

test('撞上已停靠的列車 → 撞車', () => {
  // Level 2 without switching: B parks, then A follows it into platform B.
  const g = E.createGame(LEVELS[1]);
  while (g.state.status === 'playing') g.step();
  assert.ok(failTypes(g).includes('collision'));
  assert.ok(failTypes(g).includes('wrongPlatform'));
});

test('駛出軌道', () => {
  const g = E.createGame(LEVELS[0]);
  while (g.state.status === 'playing') g.step();
  assert.deepStrictEqual(failTypes(g), ['offtrack']);
});

test('兩車同時駛出軌道到同一空格 → 只報駛出軌道', () => {
  const g = E.createGame({ map: ['a.b', 'A.B'], platforms: { A: 'N', B: 'N' }, trains: { a: 'E', b: 'W' } });
  g.step();
  assert.deepStrictEqual(failTypes(g), ['offtrack', 'offtrack']);
  assert.deepStrictEqual(g.state.trains.map((t) => [t.r, t.c]), [[0, 0], [0, 2]]);
});

test('進入錯誤月台', () => {
  const g = E.createGame({ map: ['a-B', 'A..'], platforms: { A: 'N', B: 'W' }, trains: { a: 'E' } });
  g.step();
  g.step();
  assert.deepStrictEqual(failTypes(g), ['wrongPlatform']);
});

test('轉轍器方向不接 → 出軌', () => {
  const g = E.createGame(LEVELS[2]);
  g.toggle('1'); // merge now accepts only from N; B is next to it, coming from W
  assert.strictEqual(g.state.status, 'playing');
  g.step();
  assert.deepStrictEqual(failTypes(g), ['derail']);
});

test('到站列車永久停車', () => {
  const g = play(LEVELS[1], solve(LEVELS[1]).slice(0, 8));
  const b = g.state.trains.find((t) => t.id === 'B');
  assert.ok(b.arrived);
  const pos = [b.r, b.c];
  g.step();
  const b2 = g.state.trains.find((t) => t.id === 'B');
  assert.deepStrictEqual([b2.r, b2.c], pos);
});

console.log('3. 關卡資料檢查');
test('同一列車字母出現兩次 → 報錯', () => {
  assert.throws(
    () => E.parseLevel({ map: ['a-a', 'A..'], platforms: { A: 'N' }, trains: { a: 'E' } }),
    /train "a" appears twice/,
  );
});

test('同一轉轍器符號出現兩次 → 報錯', () => {
  assert.throws(
    () => E.parseLevel({ map: ['a1-1', 'A...'], switches: { 1: { states: ['WE', 'WN'] } }, platforms: { A: 'N' }, trains: { a: 'E' } }),
    /switch "1" appears twice/,
  );
});

test('未定義符號 → 報錯', () => {
  assert.throws(
    () => E.parseLevel({ map: ['a-?', 'A..'], platforms: { A: 'N' }, trains: { a: 'E' } }),
    /unknown symbol/,
  );
});

test('內建關卡都通過資料檢查', () => {
  LEVELS.forEach((def) => assert.doesNotThrow(() => E.parseLevel(def)));
});

console.log('4. 上一步與重開');
test('上一步回到前一狀態（含切換）', () => {
  const g = E.createGame(LEVELS[0]);
  const s0 = JSON.stringify(g.state);
  g.step();
  const s1 = JSON.stringify(g.state);
  g.toggle('1');
  assert.strictEqual(g.state.switches['1'], 1);
  g.undo();
  assert.strictEqual(JSON.stringify(g.state), s1);
  g.undo();
  assert.strictEqual(JSON.stringify(g.state), s0);
  assert.strictEqual(g.canUndo, false);
  g.undo();
  assert.strictEqual(JSON.stringify(g.state), s0);
});

test('失敗後可上一步繼續玩', () => {
  const g = E.createGame(LEVELS[0]);
  while (g.state.status === 'playing') g.step();
  g.undo();
  assert.strictEqual(g.state.status, 'playing');
  assert.strictEqual(g.state.failures.length, 0);
});

test('失敗或過關後操作無效', () => {
  const g = E.createGame(LEVELS[0]);
  while (g.state.status === 'playing') g.step();
  const lost = JSON.stringify(g.state);
  g.step();
  g.toggle('1');
  assert.strictEqual(JSON.stringify(g.state), lost);
});

test('重開回到初始狀態', () => {
  const g = E.createGame(LEVELS[2]);
  const s0 = JSON.stringify(g.state);
  g.step();
  g.step();
  g.restart();
  assert.strictEqual(JSON.stringify(g.state), s0);
  assert.strictEqual(g.canUndo, false);
});

console.log(`\n全部 ${passed} 項通過`);
