// "The perfect draft": the best legal team $200 could have bought at the league's own auction prices,
// judged by season-to-date stats (hindsight). Nine starters covering PG/SG/SF/PF/C + 4 Util play all
// season; the three bench spots never play, so they only have to fit the budget.
//
// Goal: the most roto points against the real teams' current totals, ties broken by total category
// value (in standard deviations between teams). For any fixed set of category weights a knapsack finds
// the best legal nine exactly. The weights are pushed toward the categories still being lost, and every
// nine that comes out is polished with one- and two-player swaps. It is a
// search, not a proof, but an exact solver agreed with its roto points on every date checked.
//
// Only drafted players have an auction price, so undrafted players are left out. Positions are the ones
// Yahoo listed on draft day.
// Run: npm run perfect   (also feeds the dashboard via season/viz/build_velocity.js)
const fs = require('fs'), path = require('path');
const { normName } = require('../engine.js');
const { feasible, assignSlots } = require('./lineup_solver.js');

const CATS = ['fgPct', 'ftPct', 'tpm', 'pts', 'treb', 'ast', 'stl', 'blk'];
const COUNT = CATS.slice(2);
const K = ['gp', 'fgm', 'fga', 'ftm', 'fta', ...COUNT];
const SLOTS = ['PG', 'SG', 'SF', 'PF', 'C'];
const BUDGET = 200, STARTERS = 9, BENCH = 3, UTIL = STARTERS - SLOTS.length;
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

// Exact season totals per player from the cached ESPN box scores
function boxTotals(dir = path.join(__dirname, 'boxscores')) {
  const out = new Map();
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter((x) => /^\d{4}-\d\d-\d\d\.json$/.test(x))) {
    for (const p of JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).players) {
      const k = normName(p.name);
      if (!out.has(k)) out.set(k, Object.fromEntries(K.map((c) => [c, 0])));
      const o = out.get(k);
      for (const c of K) o[c] += c === 'gp' ? p.games || 1 : p[c] || 0;
    }
  }
  return out;
}

// Drafted players with season totals: exact box-score sums when they cover the same games as the stats
// snapshot, else per-game averages x games (rounded averages can be off by a dozen over a season). Matched on the stats snapshot itself, not on
// league.json rosters, which carry no stats for a drafted player who was later dropped.
function buildPool(draft, stats, box = new Map()) {
  const byName = new Map(stats.players.map((p) => [normName(p.name), p]));
  const pool = [], noStats = [];
  for (const d of draft) {
    const l = byName.get(normName(d.name));
    if (!l) { noStats.push(d.name); continue; }
    const p = { name: d.name, nbaTeam: l.nbaTeam, pos: d.pos, price: d.price, draftedBy: d.team };
    const b = box.get(normName(d.name)), exact = b && b.gp === l.gp;
    for (const k of K) p[k] = exact ? b[k] : k === 'gp' ? l.gp : l[k] * l.gp;
    pool.push(p);
  }
  return { pool, noStats };
}

function teamTotals(ps) {
  const o = Object.fromEntries(K.map((k) => [k, ps.reduce((s, p) => s + p[k], 0)]));
  o.fgPct = o.fga ? o.fgm / o.fga : 0; o.ftPct = o.fta ? o.ftm / o.fta : 0;
  return o;
}

// Best legal nine for fixed player values: DP over (filled positions, Util used, dollars spent)
function bestNine(pool, value, budget) {
  // Drop a player when nine others are each at least as good, cheap and flexible: he can always be swapped out
  const ps = pool.map((p) => ({ p, x: value(p), m: p.pos.reduce((s, z) => s | (SLOTS.includes(z) ? 1 << SLOTS.indexOf(z) : 0), 0) }))
    .sort((a, b) => b.x - a.x);
  const keep = ps.filter((a, i) => {
    let n = 0;
    for (let j = 0; j < i && n < STARTERS; j++) if (ps[j].p.price <= a.p.price && (ps[j].m & a.m) === a.m) n++;
    return n < STARTERS;
  });
  const W = budget + 1, nU = UTIL + 1, size = 32 * nU * W;
  let v = new Float64Array(size).fill(-Infinity); v[0] = 0;
  const choice = [];
  for (const { p, x, m } of keep) {
    const n = v.slice(), ch = new Int8Array(size).fill(-1);
    for (let mk = 0; mk < 32; mk++) for (let u = 0; u < nU; u++) for (let b = 0; b + p.price <= budget; b++) {
      const q = v[(mk * nU + u) * W + b] + x;
      if (q === -Infinity) continue;
      for (let s = 0; s < 5; s++) if ((m >> s & 1) && !(mk >> s & 1)) {
        const j = ((mk | 1 << s) * nU + u) * W + b + p.price;
        if (q > n[j]) { n[j] = q; ch[j] = s; }
      }
      if (u < UTIL) { const j = (mk * nU + u + 1) * W + b + p.price; if (q > n[j]) { n[j] = q; ch[j] = 5; } }
    }
    choice.push(ch); v = n;
  }
  let at = -1;
  for (let b = 0; b <= budget; b++) { const j = (31 * nU + UTIL) * W + b; if (v[j] > (at < 0 ? -Infinity : v[at])) at = j; }
  if (at < 0) return null;
  const out = [];
  for (let i = keep.length - 1, j = at; i >= 0; i--) {
    const s = choice[i][j];
    if (s < 0) continue;
    out.push(keep[i].p);
    const b = j % W, r = (j - b) / W, u = r % nU, mk = (r - u) / nU;
    j = (s < 5 ? (mk & ~(1 << s)) * nU + u : mk * nU + u - 1) * W + b - keep[i].p.price;
  }
  return out;
}

// rivals: [{ team, fgPct, ftPct, tpm, pts, ... }], the real teams' season totals
function perfectDraft(draft, stats, rivals, { box, iterations = 15 } = {}) {
  const { pool, noStats } = buildPool(draft, stats, box);
  const N = rivals.length, spend = BUDGET - BENCH; // $1 held back for each bench spot
  const col = Object.fromEntries(CATS.map((c) => [c, rivals.map((t) => t[c])]));
  const avg = {}, sd = {}, top = {};
  for (const c of CATS) { avg[c] = mean(col[c]); sd[c] = Math.sqrt(mean(col[c].map((x) => (x - avg[c]) ** 2))) || 1; top[c] = Math.max(...col[c]); }
  // Percentages become makes above the league rate, scaled by a nine's typical attempts
  const nineOf = (k) => [...pool].sort((a, b) => b.pts - a.pts).slice(0, 90).reduce((s, p) => s + p[k], 0) / 10;
  const fgS = nineOf('fga') * sd.fgPct || 1, ftS = nineOf('fta') * sd.ftPct || 1;
  for (const p of pool) {
    p.z = [(p.fgm - avg.fgPct * p.fga) / fgS, (p.ftm - avg.ftPct * p.fta) / ftS, ...COUNT.map((c) => p[c] / sd[c])];
    p.value = p.z.reduce((s, x) => s + x, 0);
  }
  // N..1 per category against the rivals, less one of them (the team it would replace)
  const catPts = (o) => CATS.map((c) => { let hi = 0, eq = 0; for (const x of col[c]) { if (x > o[c] + 1e-9) hi++; else if (x > o[c] - 1e-9) eq++; } return Math.max(1, N - hi - eq / 2); });
  const judge = (ps) => { const o = teamTotals(ps), cp = catPts(o); return { ps, totals: o, catPts: cp, points: cp.reduce((s, x) => s + x, 0), value: ps.reduce((s, p) => s + p.value, 0) }; };
  const better = (a, b) => !b || a.points > b.points + 1e-9 || (a.points > b.points - 1e-9 && a.value > b.value + 1e-9);

  // Slack: how far a nine clears the best real team in each category, in sd, as a sum over its players
  // (the goal for one category can be second place instead).
  // (FG% above a rate is linear too: makes minus rate x attempts.) All eight at 0 or more meets every goal.
  const setTargets = (goal) => { for (const p of pool) p.s = [(p.fgm - goal.fgPct * p.fga) / fgS, (p.ftm - goal.ftPct * p.fta) / ftS, ...COUNT.map((c) => (p[c] - goal[c] / STARTERS) / sd[c])]; };
  const EPS = 1e-6, C8 = CATS.length;
  // Polish: the best one- or two-player swap by (total shortfall, then total value) until none helps
  const polishNine = (ps) => {
    for (;;) {
      const sum = CATS.map((_, i) => ps.reduce((t, p) => t + p.s[i], 0));
      const cost = ps.reduce((t, p) => t + p.price, 0), on = new Set(ps), cand = pool.filter((p) => !on.has(p));
      let bs = sum.reduce((t, x) => t + Math.max(0, EPS - x), 0), bv = 0, up = null;
      const base = new Float64Array(C8);
      const check = (x, y, out, dv) => {
        let sh = 0;
        for (let i = 0; i < C8; i++) { const v = base[i] + x.s[i] + (y ? y.s[i] : 0); if (v < EPS) { sh += EPS - v; if (sh > bs + 1e-9) return; } }
        const v = dv + x.value + (y ? y.value : 0);
        if (sh > bs - 1e-9 && v <= bv + 1e-9) return;
        const next = ps.filter((p) => !out.includes(p)).concat(y ? [x, y] : [x]);
        if (feasible(next.map((p) => p.pos))) { bs = sh; bv = v; up = next; }
      };
      for (let i = 0; i < STARTERS; i++) for (let j = i; j < STARTERS; j++) {
        const out = i === j ? [ps[i]] : [ps[i], ps[j]];
        for (let k = 0; k < C8; k++) base[k] = sum[k] - out.reduce((t, p) => t + p.s[k], 0);
        const left = spend - cost + out.reduce((t, p) => t + p.price, 0), dv = -out.reduce((t, p) => t + p.value, 0);
        for (let m = 0; m < cand.length; m++) {
          if (cand[m].price > left) continue;
          if (i === j) { check(cand[m], null, out, dv); continue; }
          for (let n = m + 1; n < cand.length; n++) if (cand[m].price + cand[n].price <= left) check(cand[m], cand[n], out, dv);
        }
      }
      if (!up) return ps;
      ps = up;
    }
  };
  let best = null;
  // goal: the total to reach in each category. Updates best with every nine met on the way.
  const aim = (goal) => {
    setTargets(goal);
    const seen = new Map();
    let w = CATS.map(() => 1 / C8);
    for (let it = 0; it < iterations; it++) {
      const nine = bestNine(pool, (p) => p.s.reduce((t, x, i) => t + w[i] * x, 0), spend);
      if (!nine) break;
      seen.set(nine.map((p) => p.name).sort().join('|'), nine);
      const g = CATS.map((_, i) => nine.reduce((t, p) => t + p.s[i], 0));
      w = w.map((x, i) => x * Math.exp(-(0.4 / Math.sqrt(1 + it)) * g[i]));
      const t = w.reduce((x, y) => x + y, 0); w = w.map((x) => x / t);
    }
    for (const nine of seen.values()) for (const r of [judge(nine), judge(polishNine(nine))]) if (better(r, best)) best = r;
  };
  // The total that leaves k real teams ahead in category c
  const ranked = Object.fromEntries(CATS.map((c) => [c, [...col[c]].sort((x, y) => y - x)]));
  const goalAt = (ahead) => Object.fromEntries(CATS.map((c, i) => [c, ranked[c][Math.min(N - 1, ahead[i])]]));
  const max = N * C8;
  // Aim for all eight first; if no nine gets there, for seven firsts and a second, giving up each category in turn
  aim(top);
  if (!best) return null;
  if (best.points < max) CATS.forEach((_, i) => aim(goalAt(CATS.map((_, j) => +(i === j)))));
  // Still further off: climb from the best nine, gaining places in one category while holding the rest,
  // or while giving up one place in another
  for (let from = null; best.points < max - 1 && best !== from;) {
    from = best;
    const ahead = CATS.map((c) => col[c].filter((x) => x > from.totals[c] + 1e-9).length);
    const moves = [];
    CATS.forEach((_, i) => {
      if (ahead[i] > 0) moves.push(ahead.map((k, j) => k - (i === j)));
      if (ahead[i] > 1) CATS.forEach((_, d) => { if (d !== i) moves.push(ahead.map((k, j) => (j === i ? k - 2 : j === d ? k + 1 : k))); });
    });
    for (const m of moves) { aim(goalAt(m)); if (best.points > from.points + 1e-9) break; }
  }

  // Slots for display, then the best bench the leftover money buys
  const slots = assignSlots(best.ps), slotOf = new Map(Object.entries(slots).map(([s, p]) => [p, s]));
  const order = (p) => (slotOf.has(p) ? SLOTS.indexOf(slotOf.get(p)) : 9);
  const starters = [...best.ps].sort((a, b) => order(a) - order(b) || b.price - a.price);
  const on = new Set(starters), bench = [];
  let left = BUDGET - starters.reduce((s, p) => s + p.price, 0);
  for (let k = BENCH; k > 0; k--) {
    const p = pool.filter((q) => !on.has(q) && q.price <= left - (k - 1)).sort((a, b) => b.value - a.value)[0];
    if (!p) return null;
    bench.push(p); on.add(p); left -= p.price;
  }
  const lite = (p, slot) => ({ player: p.name, nbaTeam: p.nbaTeam, pos: p.pos, slot, price: p.price, draftedBy: p.draftedBy, gp: p.gp, line: Object.fromEntries(K.slice(1).map((k) => [k, Math.round(p[k])])) });
  return {
    asOf: stats.asOf, budget: BUDGET, spent: BUDGET - left, points: best.points, maxPoints: N * CATS.length,
    roster: [...starters.map((p) => lite(p, slotOf.get(p) || 'Util')), ...bench.map((p) => lite(p, 'BN'))],
    totals: Object.fromEntries(['gp', ...CATS].map((c) => [c, best.totals[c]])),
    cats: CATS.map((c, i) => { const lead = rivals.reduce((a, b) => (b[c] > a[c] ? b : a)); return { cat: c, total: best.totals[c], points: best.catPts[i], best: lead[c], bestTeam: lead.team }; }),
    noStats,
  };
}

// The real teams' totals through the stats date: the newest daily report (Yahoo standings plus
// box scores since), or null if there is none
function latestRivals() {
  const dir = path.join(__dirname, '..', 'reports');
  const f = fs.readdirSync(dir).filter((x) => /^\d{4}-\d\d-\d\d\.json$/.test(x)).sort().pop();
  if (!f) return null;
  const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  return { asOf: r.statsThrough || f.slice(0, 10), teams: r.teams.map((t) => ({ team: t.name, gp: t.gpNow, points: t.nowRoto.total, ...t.now })) };
}

module.exports = { perfectDraft, latestRivals, boxTotals, buildPool, bestNine };

if (require.main === module) {
  const league = JSON.parse(fs.readFileSync(path.join(__dirname, 'league.json'), 'utf8'));
  const stats = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'stats', 'latest.json'), 'utf8'));
  const rivals = latestRivals();
  const r = perfectDraft(league.draft, stats, rivals.teams, { box: boxTotals() });
  console.log(`The perfect draft: stats ${r.asOf}, rivals ${rivals.asOf}. $${r.spent} of $${r.budget}, ${r.points} of ${r.maxPoints} roto points`);
  for (const p of r.roster) console.log(`  ${p.slot.padEnd(5)}${p.player.padEnd(26)}${('$' + p.price).padStart(4)}  ${p.pos.join('/').padEnd(10)}${String(p.gp).padStart(3)} gp  ${p.draftedBy}`);
  for (const c of r.cats) console.log(`  ${c.cat.padEnd(6)} ${c.cat.endsWith('Pct') ? c.total.toFixed(3) : Math.round(c.total)}  ${c.points} pts  (best real team: ${c.best}, ${c.bestTeam})`);
  if (r.noStats.length) console.log(`No games in the stats snapshot: ${r.noStats.join(', ')}`);
}
