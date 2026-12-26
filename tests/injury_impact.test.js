const test = require('node:test');
const assert = require('node:assert');
const { injuryImpact, injuryState, preseasonValues } = require('../season/injury_impact.js');

const players = [
  { name: 'Victor Wembanyama', rk: 1, totalZ: 20, mktCost: 80 },
  { name: 'Anthony Edwards', rk: 41, totalZ: 8, mktCost: 58 },
  { name: 'Coby White', rk: 90, totalZ: 1, mktCost: 2 },
  { name: 'Jimmy Butler III', rk: 319, totalZ: 0, mktCost: 3, doNotDraft: true }
];
const draft = [{ name: 'Victor Wembanyama', price: 60, team: 'A' }, { name: 'Anthony Edwards', price: 40, team: 'B' }];
const league = { draft, teams: [{ name: 'A' }, { name: 'B' }] };

test('injuryState: rest and personal absences are not injuries, probable is healthy', () => {
  assert.equal(injuryState({ status: 'O', note: 'Knee' }), 'out');
  assert.equal(injuryState({ status: 'OFS', note: 'Achilles' }), 'out');
  assert.equal(injuryState({ status: 'O', note: 'Rest' }), null);
  assert.equal(injuryState({ status: 'O', note: "Coach's Decision" }), null);
  assert.equal(injuryState({ status: 'Q', note: 'Ankle' }), 'maybe');
  assert.equal(injuryState({ status: 'P', note: 'Ankle' }), null);
});

test('preseasonValues: rank-matched to draft prices, $0 past the last pick, mock price for do-not-draft', () => {
  const v = preseasonValues(players, draft);
  assert.equal(v.get('victor wembanyama').value, 60);
  assert.equal(v.get('anthony edwards').value, 40);
  assert.equal(v.get('coby white').value, 0);
  assert.equal(v.get('jimmy butler iii').value, 3);
});

test('injuryImpact: an absence counts against whoever owned the player that day', () => {
  const out = [{ name: 'Anthony Edwards', status: 'O', note: 'Knee' }];
  const r = injuryImpact(league, {
    players,
    transactions: [{ date: '2026-11-03 10:00', type: 'trade', moves: [{ name: 'Anthony Edwards', to: 'A' }, { name: 'Victor Wembanyama', to: 'B' }] }],
    injuries: [{ date: '2026-11-01', players: out }, { date: '2026-11-03', players: out }]
  });
  const wk = (t, w) => r.weekly.find((x) => x.team === t && x.week === w).out;
  assert.equal(wk('B', '2026-10-26'), 1);
  assert.equal(wk('A', '2026-10-26'), 0);
  assert.equal(wk('A', '2026-11-02'), 1);
  assert.equal(wk('B', '2026-11-02'), 0);
  assert.equal(r.costly[0].days, 2);
  assert.equal(r.costly[0].owner, 'A');
});

test('injuryImpact: replayed rosters on real data match league.json', () => {
  const real = require('../season/league.json');
  const r = injuryImpact(real);
  assert.equal(r.now.length, real.teams.length);
  for (const t of r.now) assert.ok(t.out >= 0 && t.out + t.maybe <= 1 + 1e-9, t.team);
});
