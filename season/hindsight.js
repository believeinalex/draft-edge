// "What could have been": each team's season roto finish had it started its best legal nine
// every week, judged by what players actually did (perfect hindsight). Uses the locked weekly
// rosters (season/lineups) and the cached ESPN box scores (season/boxscores), so it runs offline.
// Two scenarios: the team alone sets its best lineups (everyone else as they really were), and
// every team does at once. "Best nine" maximizes the morning report's 8-category player value for
// that week's actual stats, over PG/SG/SF/PF/C + 4 Util. Players added after a lock count from the
// next lock, as in Yahoo.
// Run: npm run hindsight   (also feeds the dashboard via season/viz/build_velocity.js)
const fs = require('fs'), path = require('path');
const { normName } = require('../engine.js');
const { mondayOf, buildScorer } = require('./morning_report.js');
const { feasible } = require('./lineup_solver.js');

const SEASON_START = '2026-10-20';
const LD = path.join(__dirname, 'lineups'), BD = path.join(__dirname, 'boxscores');
const CATS = ['fgPct', 'ftPct', 'tpm', 'pts', 'treb', 'ast', 'stl', 'blk'];
const K = ['gp', 'fgm', 'fga', 'ftm', 'fta', 'tpm', 'pts', 'treb', 'ast', 'stl', 'blk'];
const INACTIVE = new Set(['BN', 'IL', 'IL+', 'NA']);
const zero = () => Object.fromEntries(K.map((k) => [k, 0]));
const add = (a, l) => { for (const k of K) a[k] += l[k] || 0; };
const addDay = (d) => new Date(Date.parse(d + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10);

function combos(n, k, s = 0, c = [], out = []) {
  if (c.length === k) { out.push([...c]); return out; }
  for (let i = s; i < n; i++) { c.push(i); combos(n, k, i + 1, c, out); c.pop(); }
  return out;
}

// Roto points per team (ties share the average); rank = 1 + teams with strictly more points
function roto(totals) {
  const rows = [...totals].map(([team, x]) => ({ team, ...x, fgPct: x.fga ? x.fgm / x.fga : 0, ftPct: x.fta ? x.ftm / x.fta : 0 }));
  for (const c of CATS) for (const r of rows) {
    const lower = rows.filter((q) => q[c] < r[c] - 1e-12).length, eq = rows.filter((q) => Math.abs(q[c] - r[c]) < 1e-12).length;
    r['p_' + c] = lower + (eq + 1) / 2;
  }
  rows.forEach((r) => { r.points = CATS.reduce((s, c) => s + r['p_' + c], 0); });
  rows.forEach((r) => { r.rank = 1 + rows.filter((q) => q.points > r.points + 1e-9).length; });
  return new Map(rows.map((r) => [r.team, r]));
}

function hindsight(league, { end } = {}) {
  const files = fs.readdirSync(LD).filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort();
  const lineupFor = (d) => {
    const wk = mondayOf(d), same = files.filter((f) => mondayOf(f.slice(0, 10)) === wk);
    return same.length ? same[same.length - 1] : [...files].reverse().find((f) => f.slice(0, 10) <= d);
  };
  const match = (n) => n && league.teams.find((t) => t.name === n || (t.previousNames || []).includes(n) || normName(t.name) === normName(n));
  const resolve = (names, n) => {
    const m = n.match(/^([A-Za-z])\.\s+(.+)$/);
    if (!m) return n;
    return names.find((x) => { const k = normName(x); return k.startsWith(m[1].toLowerCase()) && k.endsWith(' ' + normName(m[2])); }) || n;
  };

  // week -> team -> { pool, active, lines }
  const weeks = new Map();
  let last = null;
  // Days with no cached file had no games (e.g. Election Day, Thanksgiving); stop at the last cached day
  const cached = fs.readdirSync(BD).filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f)).map((f) => f.slice(0, 10)).sort();
  const stop = end && end < cached[cached.length - 1] ? end : cached[cached.length - 1];
  for (let d = SEASON_START; d <= stop; d = addDay(d)) {
    const bf = path.join(BD, d + '.json');
    if (!fs.existsSync(bf)) continue;
    const day = JSON.parse(fs.readFileSync(bf, 'utf8'));
    if (!day.complete) break;
    const wk = mondayOf(d);
    if (!weeks.has(wk)) {
      const f = lineupFor(d);
      if (!f) break;
      const snap = JSON.parse(fs.readFileSync(path.join(LD, f), 'utf8'));
      const used = new Set(snap.teams.map((b) => match(b.team)).filter(Boolean).map((t) => t.name));
      const left = league.teams.filter((t) => !used.has(t.name));
      const W = new Map();
      for (const b of snap.teams) {
        let tm = match(b.team);
        if (!tm) { if (left.length !== 1) throw new Error(`hindsight: can't tell which team a block in ${f} is`); tm = left[0]; }
        const names = tm.roster.map((r) => r.name).concat(tm.pendingOut || []);
        const pool = b.players.map((p) => ({ name: resolve(names, p.name), pos: p.pos || [], slot: p.slot }));
        W.set(tm.name, { pool, active: new Set(pool.filter((p) => !INACTIVE.has(p.slot)).map((p) => normName(p.name))), lines: new Map(), benchGames: [] });
      }
      weeks.set(wk, W);
    }
    const W = weeks.get(wk), idx = new Map();
    for (const o of W.values()) for (const p of o.pool) idx.set(normName(p.name), o);
    for (const pl of day.players) {
      const o = idx.get(normName(pl.name));
      if (!o) continue;
      const k = normName(pl.name);
      if (!o.active.has(k)) o.benchGames.push({ date: d, week: wk, ...pl, slot: (o.pool.find((p) => normName(p.name) === k) || {}).slot });
      if (!o.lines.has(k)) o.lines.set(k, zero());
      add(o.lines.get(k), { ...pl, gp: pl.games || 1 });
    }
    last = d;
  }

  const score = buildScorer();
  const act = new Map(), opt = new Map(), missed = new Map();
  for (const t of league.teams) { act.set(t.name, zero()); opt.set(t.name, zero()); missed.set(t.name, new Map()); }
  for (const W of weeks.values()) {
    for (const [team, o] of W) {
      const pool = o.pool.map((p) => { const l = o.lines.get(normName(p.name)) || zero(); return { ...p, l, v: l.gp ? score(l) : -99 }; });
      for (const p of pool) if (o.active.has(normName(p.name))) add(act.get(team), p.l);
      let best = null, bv = -Infinity;
      for (const c of combos(pool.length, Math.min(9, pool.length))) {
        const ps = c.map((i) => pool[i]);
        if (!feasible(ps.map((p) => p.pos))) continue;
        const v = ps.reduce((s, p) => s + p.v, 0);
        if (v > bv) { bv = v; best = ps; }
      }
      if (!best) best = pool.filter((p) => o.active.has(normName(p.name)));
      for (const p of best) {
        add(opt.get(team), p.l);
        if (!o.active.has(normName(p.name)) && p.l.gp) { const m = missed.get(team); m.set(p.name, (m.get(p.name) || 0) + 1); }
      }
    }
  }

  // Biggest single game each team left on its bench (same 8-category value as the lineup choice)
  const bigGame = new Map();
  for (const W of weeks.values()) for (const [team, o] of W) for (const g of o.benchGames) {
    const v = score({ ...g, gp: 1 }), cur = bigGame.get(team);
    if (!cur || v > cur.value) bigGame.set(team, { player: g.name, date: g.date, week: g.week, nbaTeam: g.nbaTeam, slot: g.slot, value: Math.round(v * 100) / 100,
      line: { pts: g.pts, treb: g.treb, ast: g.ast, tpm: g.tpm, stl: g.stl, blk: g.blk, fgm: g.fgm, fga: g.fga, ftm: g.ftm, fta: g.fta } });
  }
  const A = roto(act), O = roto(opt);
  const teams = league.teams.map((t) => {
    const alone = roto(new Map([...act].map(([n, x]) => [n, n === t.name ? opt.get(n) : x]))).get(t.name);
    const a = A.get(t.name), o = O.get(t.name);
    const catGain = CATS.map((c) => ({ cat: c, d: alone['p_' + c] - a['p_' + c] })).filter((x) => x.d !== 0);
    const benched = [...missed.get(t.name)].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([player, weeks]) => ({ player, weeks }));
    return {
      team: t.name, actualRank: a.rank, actualPts: a.points, aloneRank: alone.rank, alonePts: alone.points,
      allRank: o.rank, allPts: o.points, gpActual: a.gp, gpBest: o.gp, catGain, benched, bigGame: bigGame.get(t.name) || null,
    };
  }).sort((x, y) => x.actualRank - y.actualRank || y.actualPts - x.actualPts);
  return { from: SEASON_START, through: last, weeks: weeks.size, teams };
}

module.exports = { hindsight };

if (require.main === module) {
  const league = JSON.parse(fs.readFileSync(path.join(__dirname, 'league.json'), 'utf8'));
  const r = hindsight(league, { end: process.argv[2] });
  console.log(`What could have been: ${r.weeks} weeks, ${r.from} to ${r.through} (perfect hindsight)`);
  console.log('Actual        Alone-best    Everyone-best  Team');
  for (const t of r.teams) {
    const f = (rk, p) => `${String(rk).padStart(2)} (${p.toFixed(1).padStart(4)})`.padEnd(14);
    console.log(f(t.actualRank, t.actualPts) + f(t.aloneRank, t.alonePts) + f(t.allRank, t.allPts) + t.team + (t.benched.length ? `  [benched: ${t.benched.map((b) => `${b.player} ${b.weeks}w`).join(', ')}]` : ''));
  }
  console.log('\nBiggest game left on the bench');
  for (const t of r.teams) { const g = t.bigGame; if (!g) { console.log(`  ${t.team}: none`); continue; }
    const l = g.line; console.log(`  ${t.team}: ${g.player} (${g.nbaTeam}, ${g.slot}) ${g.date}: ${l.pts} pts, ${l.treb} reb, ${l.ast} ast, ${l.tpm} 3PM, ${l.stl} stl, ${l.blk} blk, ${l.fgm}-${l.fga} FG, ${l.ftm}-${l.fta} FT (value ${g.value})`); }
}
