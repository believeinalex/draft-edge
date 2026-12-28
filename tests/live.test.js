const test = require('node:test');
const assert = require('node:assert');
const { gameClock, rate } = require('../season/live.js');
const { buildScorer } = require('../season/morning_report.js');

test('live game clock: regulation, overtime, pre and final', () => {
  assert.strictEqual(gameClock({ type: { state: 'pre' }, period: 0 }).elapsed, 0);
  assert.strictEqual(gameClock({ type: { state: 'in' }, period: 3, displayClock: '6:00' }).elapsed, 30);
  assert.ok(Math.abs(gameClock({ type: { state: 'in' }, period: 4, displayClock: '30.0' }).elapsed - 47.5) < 1e-9);
  const ot = gameClock({ type: { state: 'in' }, period: 5, displayClock: '2:30' });
  assert.deepStrictEqual([ot.elapsed, ot.length], [50.5, 53]);
  assert.strictEqual(gameClock({ type: { state: 'post' }, period: 4 }).elapsed, 48);
});

test('live rating: a player exactly on his per-minute projection has zero Prod', () => {
  const score = buildScorer();
  const proj = { mpg: 30, fgm: 8, fga: 16, ftm: 4, fta: 5, tpm: 2, pts: 22, treb: 6, ast: 4, stl: 1, blk: 1 };
  const half = Object.fromEntries(Object.entries(proj).map(([k, v]) => [k, v / 2]));
  // Halfway through, 15 minutes played, exactly half his line
  const r = rate({ ...half, min: 15, pf: 1 }, proj, { elapsed: 24, length: 48, final: false }, score);
  assert.ok(Math.abs(r.prod) < 1e-9 && Math.abs(r.finish) < 1e-9);
  assert.strictEqual(r.finalMin, 30);
  // Same line but the game is over: he lost 15 minutes, so Finish is negative and all from Mins
  const f = rate({ ...half, min: 15, pf: 1 }, proj, { elapsed: 48, length: 48, final: true }, score);
  assert.ok(Math.abs(f.prod) < 1e-9 && f.finish < 0 && Math.abs(f.mins - f.finish) < 1e-9);
});
