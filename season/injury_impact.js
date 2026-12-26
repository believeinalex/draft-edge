// Injury impact: who was out each day, and what that was worth to each team. Feeds the dashboard's
// Injuries section (season/viz/build_velocity.js); offline, from saved data only.
//
// - Out = Yahoo status O / OFS / INJ in season/injuries/YYYY-MM-DD.json, except absences that are not
//   injuries (rest, personal, suspension...). Questionable = Q / GTD / DTD / D. Probable counts as healthy.
// - Value = preseason per-game projection (totalZ) turned into draft dollars by rank: the k-th best
//   projection is worth the k-th highest price paid at the draft; past the last pick it is $0. Players on
//   the Do Not Draft list have a zeroed projection, so they use their mock-draft price (mktCost).
//   players.js `rk` is NOT used: it is weighted by projected games, so it hides already-injured stars.
// - Rosters are replayed from the draft and season/transactions.json, so each day uses that day's roster.
const fs = require('fs'), path = require('path');
const { normName } = require('../engine.js');
const { applyTransactions } = require('./build_season.js');
const { mondayOf } = require('./morning_report.js');

const OUT = new Set(['O', 'OFS', 'INJ']);
const MAYBE = new Set(['Q', 'GTD', 'DTD', 'D']);
const NOT_INJURY = /^(rest|personal|suspension|not injury related|coach.s decision)$/i;

/** 'out', 'maybe' or null for one row of Yahoo's injury report. */
function injuryState(row) {
  if (NOT_INJURY.test((row.note || '').trim())) return null;
  return OUT.has(row.status) ? 'out' : MAYBE.has(row.status) ? 'maybe' : null;
}

/** Map of normalized name -> { name, value, z }, value in draft dollars. */
function preseasonValues(players, draft) {
  const prices = draft.map((p) => p.price).sort((a, b) => b - a);
  const ranked = players.filter((p) => !p.doNotDraft).sort((a, b) => b.totalZ - a.totalZ);
  const all = ranked.map((p, i) => ({ name: p.name, z: p.totalZ, value: prices[i] || 0 }));
  for (const p of players.filter((q) => q.doNotDraft)) all.push({ name: p.name, z: p.totalZ, value: p.mktCost || 0 });
  all.sort((a, b) => b.value - a.value || b.z - a.z);
  return new Map(all.map((p) => [normName(p.name), p]));
}

function loadInjuries(dir = path.join(__dirname, 'injuries')) {
  return fs.readdirSync(dir).filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort()
    .map((f) => ({ date: f.slice(0, 10), players: JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).players }));
}

function injuryImpact(league, { players, transactions, injuries, through } = {}) {
  players = players || require('../players.js');
  transactions = transactions || JSON.parse(fs.readFileSync(path.join(__dirname, 'transactions.json'), 'utf8')).transactions;
  injuries = injuries || loadInjuries();
  const values = preseasonValues(players, league.draft);
  const valueOf = (n) => (values.get(normName(n)) || { value: 0 }).value;
  const top = [...values.keys()].slice(0, 100);

  const teams = league.teams.map((t) => ({ name: t.name, acquisitions: 0, roster: league.draft.filter((p) => p.team === t.name).map((p) => ({ ...p })) }));
  let pending = [...transactions].sort((a, b) => a.date.localeCompare(b.date));
  const topDaily = [], teamDays = [], absences = new Map();

  for (const day of injuries) {
    const due = pending.filter((t) => t.date.slice(0, 10) <= day.date);
    pending = pending.slice(due.length);
    applyTransactions(teams, due);
    const state = new Map();
    for (const row of day.players) { const s = injuryState(row); if (s) state.set(normName(row.name), { s, note: row.note }); }

    const pick = (s) => top.filter((n) => state.get(n) && state.get(n).s === s).map((n) => values.get(n).name);
    topDaily.push({ date: day.date, out: pick('out'), maybe: pick('maybe') });

    for (const [n, st] of state) {
      if (st.s !== 'out' || !values.has(n) || !values.get(n).value) continue;
      const a = absences.get(n) || { player: values.get(n).name, value: values.get(n).value, days: 0 };
      a.days++; a.note = st.note; a.last = day.date; absences.set(n, a);
    }

    for (const t of teams) {
      const ps = t.roster.map((r) => ({ player: r.name, value: valueOf(r.name), ...(state.get(normName(r.name)) || { s: null }) })).sort((a, b) => b.value - a.value);
      const sum = (s) => ps.filter((p) => p.s === s).reduce((x, p) => x + p.value, 0);
      teamDays.push({ date: day.date, team: t.name, total: ps.reduce((x, p) => x + p.value, 0), out: sum('out'), maybe: sum('maybe'), players: ps });
    }
  }

  const share = (rs, k) => { const tot = rs.reduce((s, r) => s + r.total, 0); return tot ? rs.reduce((s, r) => s + r[k], 0) / tot : 0; };
  const lastDate = injuries.length ? injuries[injuries.length - 1].date : null;
  const weekKeys = [...new Set(injuries.map((d) => mondayOf(d.date)))];
  const now = [], weekly = [], season = [];
  for (const t of teams) {
    const rs = teamDays.filter((r) => r.team === t.name);
    const cur = rs[rs.length - 1];
    if (!cur) continue;
    now.push({ team: t.name, total: cur.total, out: share([cur], 'out'), maybe: share([cur], 'maybe'),
      outPlayers: cur.players.filter((p) => p.s === 'out'), maybePlayers: cur.players.filter((p) => p.s === 'maybe'),
      top: { player: cur.players[0].player, share: cur.total ? cur.players[0].value / cur.total : 0 } });
    for (const w of weekKeys) {
      const wk = rs.filter((r) => mondayOf(r.date) === w), cost = new Map();
      for (const r of wk) for (const p of r.players) if (p.s === 'out' && p.value) cost.set(p.player, (cost.get(p.player) || 0) + p.value);
      weekly.push({ team: t.name, week: w, days: wk.length, out: share(wk, 'out'), who: [...cost].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n]) => n) });
    }
    // The luck chart pairs this with the standings, so it stops where the standings do
    season.push({ team: t.name, out: share(rs, 'out'), outToStandings: share(rs.filter((r) => !through || r.date <= through), 'out') });
  }

  const owner = new Map(teams.flatMap((t) => t.roster.map((r) => [normName(r.name), t.name])));
  const paid = new Map(league.draft.map((p) => [normName(p.name), p.price]));
  const costly = [...absences].map(([n, a]) => ({ ...a, key: n, owner: owner.get(n) || null, paid: paid.has(n) ? paid.get(n) : null, of: injuries.length, current: a.last === lastDate, cost: (a.value * a.days) / injuries.length }))
    .sort((a, b) => b.cost - a.cost);
  return { from: injuries.length ? injuries[0].date : null, asOf: lastDate, topDaily, now, weekly, season, costly };
}

module.exports = { injuryImpact, injuryState, preseasonValues };
