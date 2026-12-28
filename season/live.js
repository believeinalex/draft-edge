const fs = require('fs');
const path = require('path');
const PLAYERS = require('../players.js');
const { normName } = require('../engine.js');
const { buildScorer, activeLineups, ESPN_TEAM, INACTIVE_SLOTS } = require('./morning_report.js');
const { countsForStats } = require('./boxscores.js');
const { applyFocus } = require('./focus.js');

/**
 * Live tracker: how tonight's players on both managed teams are doing against their projections,
 * judged by the minutes they've played. Pulls ESPN's live box scores on every call (no cache).
 *
 * For each player in a game:
 * - MIN: minutes played vs minutes expected by now (projected MPG x share of the game elapsed).
 * - Prod: production vs the projection prorated to the minutes he has actually played (8-cat z units,
 *   same scale as the morning report's "vs proj"). Positive = beating his per-minute projection.
 * - Mins: what his minutes so far are worth or cost, assuming his usual share of the minutes left.
 * - Finish: projected final line (actual so far + projection for his usual share of the rest) vs a
 *   full projected game. Finish = Prod + Mins.
 * - Over/under: the categories furthest from the minutes-prorated projection, in raw counts.
 *
 * Usage: node season/live.js [--team Finn] [--all] [--watch [secs]] [--proj sheet.csv] [--date YYYY-MM-DD]
 *   --all      also show bench/IL players with a game tonight (they don't count this week)
 *   --watch N  refresh every N seconds (default 60) until every game is final
 *   --proj     per-game projection sheet (Hashtag export, like utils/projections/*.csv) instead of players.js
 * In the cloud container, run with NODE_USE_ENV_PROXY=1 (npm run live does).
 */

const API = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba';
const COUNT = ['tpm', 'pts', 'treb', 'ast', 'stl', 'blk'];
const LABEL = { tpm: '3s', pts: 'pts', treb: 'reb', ast: 'ast', stl: 'stl', blk: 'blk' };
const KEYS = ['fgm', 'fga', 'ftm', 'fta', ...COUNT];
const readJson = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const espnAbbr = t => ESPN_TEAM[t] || t;

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); if (i < 0) return undefined; const v = args[i + 1]; return v && !v.startsWith('--') ? v : dflt; };
const has = name => args.includes(name);

async function getJson(url, tries = 3) {
  let err;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { cache: 'no-store' });
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return await r.json();
    } catch (e) { err = e; await new Promise(r => setTimeout(r, 400 * (i + 1))); }
  }
  throw err;
}

const pair = s => { const m = /^(\d+)-(\d+)$/.exec(s || ''); return m ? [+m[1], +m[2]] : [0, 0]; };
const num = s => { const n = parseInt(s, 10); return Number.isFinite(n) ? n : 0; };

// Minutes of game time elapsed and the game's length so far (48 + 5 per overtime)
function gameClock(status) {
  const t = status.type || {};
  const p = status.period || 0;
  if (t.state === 'pre') return { elapsed: 0, length: 48 };
  if (t.state === 'post') return { elapsed: Math.max(48, 48 + 5 * (p - 4)), length: Math.max(48, 48 + 5 * (p - 4)) };
  const c = String(status.displayClock || '0');
  const clock = c.includes(':') ? (+c.split(':')[0]) + (+c.split(':')[1]) / 60 : (+c || 0) / 60;
  const elapsed = p <= 4 ? (p - 1) * 12 + (12 - clock) : 48 + (p - 5) * 5 + (5 - clock);
  return { elapsed: Math.max(0, elapsed), length: Math.max(48, 48 + 5 * (p - 4)) };
}

// Every athlete in a summary's box score, including those listed as not playing
function boxAthletes(summary) {
  const out = [];
  for (const team of (summary.boxscore && summary.boxscore.players) || []) {
    for (const group of team.statistics || []) {
      const idx = Object.fromEntries((group.labels || []).map((l, i) => [l, i]));
      for (const a of group.athletes || []) {
        const s = a.stats || [];
        const base = { name: a.athlete.displayName, nbaTeam: team.team.abbreviation, starter: !!a.starter, ejected: !!a.ejected };
        if (!s.length || a.didNotPlay) { out.push({ ...base, dnp: true, reason: a.reason || 'DNP' }); continue; }
        const [fgm, fga] = pair(s[idx.FG]), [tpm] = pair(s[idx['3PT']]), [ftm, fta] = pair(s[idx.FT]);
        out.push({ ...base, min: num(s[idx.MIN]), pf: num(s[idx.PF]), fgm, fga, ftm, fta, tpm, pts: num(s[idx.PTS]), treb: num(s[idx.REB]), ast: num(s[idx.AST]), stl: num(s[idx.STL]), blk: num(s[idx.BLK]) });
      }
    }
  }
  return out;
}

// Hashtag export sheet -> Map(normName -> per-game projection with mpg)
function loadSheet(file) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(l => l.trim());
  const split = l => (l.match(/("[^"]*"|[^,]*)(,|$)/g) || []).map(c => c.replace(/,$/, '').replace(/^"|"$/g, '').trim());
  const head = split(lines[0]);
  const col = (r, n) => r[head.indexOf(n)];
  const att = str => { const m = String(str || '').match(/\(([\d.]+)\/([\d.]+)\)/); return m ? [+m[1], +m[2]] : [0, 0]; };
  const threes = head.find(h => h === '3PTM' || h === '3:00 PM' || h === '3PM');
  const out = new Map();
  for (const l of lines.slice(1)) {
    const r = split(l); const name = col(r, 'PLAYER'); if (!name) continue;
    const [fgm, fga] = att(col(r, 'FG%')), [ftm, fta] = att(col(r, 'FT%'));
    out.set(normName(name), { name, mpg: +col(r, 'MPG') || 0, fgm, fga, ftm, fta, tpm: +col(r, threes) || 0, pts: +col(r, 'PTS') || 0, treb: +(col(r, 'TREB') ?? col(r, 'REB')) || 0, ast: +col(r, 'AST') || 0, stl: +col(r, 'STL') || 0, blk: +col(r, 'BLK') || 0 });
  }
  return out;
}

const scaleLine = (p, f) => Object.fromEntries(KEYS.map(k => [k, (p[k] || 0) * f]));
const addLines = (a, b) => Object.fromEntries(KEYS.map(k => [k, (a[k] || 0) + (b[k] || 0)]));
const sgn = (v, d = 1) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d);
const fmtMin = m => m.toFixed(0);

// Compares a live line with the projection; returns the row's numbers
function rate(player, proj, clock, score) {
  const mpg = proj.mpg || 30;
  const frac = clock.length ? Math.min(1, clock.elapsed / 48) : 0; // share of regulation elapsed
  const done = clock.final || player.ejected || player.pf >= 6;
  const expNow = mpg * frac;
  const remMin = done ? 0 : Math.max(0, mpg * (1 - frac));
  const actual = Object.fromEntries(KEYS.map(k => [k, player[k] || 0]));
  const prorated = scaleLine(proj, player.min / mpg);
  const final = addLines(actual, scaleLine(proj, remMin / mpg));
  const prod = score(actual) - score(prorated);
  const finish = score(final) - score(proj);
  // Category gaps vs the minutes-prorated projection, weighted by each category's z scale
  const { stats, fgAvg, ftAvg } = score;
  const gaps = COUNT.map(c => ({ c, raw: actual[c] - prorated[c], z: (actual[c] - prorated[c]) / stats[c].s }));
  const fgImp = (actual.fgm - fgAvg * actual.fga) - (prorated.fgm - fgAvg * prorated.fga);
  const ftImp = (actual.ftm - ftAvg * actual.fta) - (prorated.ftm - ftAvg * prorated.fta);
  gaps.push({ c: 'FG', raw: fgImp, z: fgImp / stats.fg.s, pct: true }, { c: 'FT', raw: ftImp, z: ftImp / stats.ft.s, pct: true });
  return { expNow, finalMin: player.min + remMin, prod, mins: finish - prod, finish, gaps, prorated };
}

function gapText(gaps) {
  const fmt = g => g.pct ? `${g.c}${g.z > 0 ? '▲' : '▼'}` : `${sgn(g.raw, 0)} ${LABEL[g.c]}`;
  const sig = gaps.filter(g => Math.abs(g.z) >= 0.35 && (g.pct || Math.abs(g.raw) >= 0.5)).sort((a, b) => Math.abs(b.z) - Math.abs(a.z)).slice(0, 4);
  const up = sig.filter(g => g.z > 0).map(fmt), down = sig.filter(g => g.z < 0).map(fmt);
  return [up.join(' '), down.join(' ')].filter(Boolean).join(' · ') || 'on projection';
}

async function snapshot() {
  const league = readJson(path.join(__dirname, 'league.json'));
  const focus = applyFocus(league);
  const managed = league.managedTeams || [];
  const wantTeam = opt('--team');
  const teams = managed.filter(n => !wantTeam || n.toLowerCase().includes(wantTeam.toLowerCase()));
  if (!teams.length) throw new Error(`--team "${wantTeam}" matches no managed team (${managed.join(', ')})`);

  const projBy = new Map(PLAYERS.map(p => [normName(p.name), p]));
  const sheet = opt('--proj');
  if (sheet) for (const [k, v] of loadSheet(sheet)) projBy.set(k, Object.assign({}, projBy.get(k) || {}, v));
  const score = buildScorer();

  // Locked lineup for this week (active and, with --all, inactive players)
  const lineupDir = path.join(__dirname, 'lineups');
  const files = fs.readdirSync(lineupDir).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  const snap = files.length ? readJson(path.join(lineupDir, files[files.length - 1])) : null;
  const active = activeLineups(league, snap, projBy);
  const rosterTeam = new Map(league.teams.flatMap(t => t.roster.map(r => [normName(r.name), r.nbaTeam])));
  const injBy = new Map(league.teams.flatMap(t => t.roster.filter(r => r.injury).map(r => [normName(r.name), r.injury.status])));

  const date = opt('--date') || new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const board = await getJson(`${API}/scoreboard?dates=${date.replace(/-/g, '')}`);
  const events = (board.events || []).filter(countsForStats);
  const games = new Map(); // ESPN team abbr -> game
  const box = new Map(); // normName -> box line
  await Promise.all(events.map(async e => {
    const comp = e.competitions[0];
    const clock = gameClock(e.status);
    clock.final = e.status.type.state === 'post';
    const sides = comp.competitors.map(c => ({ abbr: c.team.abbreviation, score: +c.score || 0, home: c.homeAway === 'home' }));
    const g = { id: e.id, state: e.status.type.state, detail: e.status.type.shortDetail, period: e.status.period, displayClock: e.status.displayClock, halftime: e.status.type.name === 'STATUS_HALFTIME', clock, sides };
    for (const s of sides) games.set(s.abbr, g);
    if (g.state === 'pre') return;
    const summary = await getJson(`${API}/summary?event=${e.id}`);
    for (const a of boxAthletes(summary)) box.set(normName(a.name), { ...a, game: g });
  }));

  const out = { date, sheet, lineupAsOf: snap && snap.asOf, teams: [], counts: { pre: 0, in: 0, post: 0 } };
  for (const e of games.values()) out.counts[e.state]++;
  for (const tn of teams) {
    const block = snap && snap.teams.find(b => b.team === tn || (league.teams.find(t => t.name === tn).previousNames || []).includes(b.team));
    const actives = (active.get(tn) || { players: [] }).players;
    const inactive = has('--all') && block ? block.players.filter(p => INACTIVE_SLOTS.has(p.slot)) : [];
    const rows = [];
    for (const [p, counts] of [...actives.map(p => [p, true]), ...inactive.map(p => [p, false])]) {
      const k = normName(p.name);
      const proj = projBy.get(k);
      const b = box.get(k);
      const abbr = espnAbbr((b && b.nbaTeam) || rosterTeam.get(k) || p.nbaTeam);
      const g = (b && b.game) || games.get(abbr) || games.get(espnAbbr(p.nbaTeam));
      const row = { name: p.name, slot: p.slot, abbr, counts, proj, game: g, box: b, inj: injBy.get(k) };
      if (!g) row.state = 'off';
      else if (g.state === 'pre') row.state = 'pre';
      else if (!b || b.dnp) row.state = 'dnp';
      else {
        row.state = g.state;
        if (proj) Object.assign(row, rate(b, proj, g.clock, score));
      }
      rows.push(row);
    }
    out.teams.push({ name: tn, rows });
  }
  return out;
}

function gameText(r) {
  const g = r.game;
  if (!g) return 'no game';
  const me = r.box ? r.box.nbaTeam : r.abbr;
  const mine = g.sides.find(s => s.abbr === me) || g.sides[0];
  const opp = g.sides.find(s => s !== mine);
  const vs = `${mine.home ? 'vs' : '@'} ${opp.abbr}`;
  if (g.state === 'pre') return `${vs} ${g.detail.replace(/^.* - /, '')}`;
  const margin = mine.score - opp.score;
  const clk = String(g.displayClock || '');
  const where = g.state === 'post' ? 'F' : g.halftime ? 'Half' : `${g.period > 4 ? 'OT' + (g.period > 5 ? g.period - 4 : '') : 'Q' + g.period} ${clk.includes(':') ? clk : '0:' + String(Math.floor(+clk || 0)).padStart(2, '0')}`;
  const flags = [];
  if (g.state === 'in' && Math.abs(margin) >= 20 && g.clock.elapsed >= 36) flags.push('blowout');
  return `${where} ${vs} ${margin >= 0 ? '+' : '−'}${Math.abs(margin)}${flags.length ? ' ⚠ ' + flags.join(', ') : ''}`;
}

function render(s) {
  const md = [];
  const now = new Date().toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
  md.push(`# Live vs projection — ${s.date}, ${now} ET`, '');
  md.push(`Games: ${s.counts.in} live, ${s.counts.post} final, ${s.counts.pre} to come. Lineup locked ${s.lineupAsOf || '?'}; projections ${s.sheet ? path.basename(s.sheet) : 'players.js'}.`, '');
  for (const t of s.teams) {
    const rated = t.rows.filter(r => r.counts && r.finish !== undefined);
    const net = rated.reduce((a, r) => a + r.finish, 0);
    const tally = st => t.rows.filter(r => r.counts && r.state === st).length;
    md.push(`## ${t.name}`, '');
    md.push(`${tally('in')} live · ${tally('post')} final · ${tally('pre')} to come · ${tally('off')} no game${tally('dnp') ? ` · ${tally('dnp')} not playing` : ''} — **net finish ${sgn(net)}** vs projection`, '');
    // Team category gaps vs minutes-prorated projections (active players only)
    if (rated.length) {
      const cat = {};
      for (const r of rated) for (const g of r.gaps) { cat[g.c] = cat[g.c] || { c: g.c, raw: 0, z: 0, pct: g.pct }; cat[g.c].raw += g.raw; cat[g.c].z += g.z; }
      md.push(`Team vs prorated projection: ${gapText(Object.values(cat))}`, '');
    }
    md.push('| Player | Game | MIN (exp) | Prod | Mins | Finish | Over / under proj |', '|---|---|---|---:|---:|---:|---|');
    const order = { in: 0, post: 1, dnp: 2, pre: 3, off: 4 };
    const rows = [...t.rows].sort((a, b) => (b.counts - a.counts) || (order[a.state] - order[b.state]) || ((b.finish ?? 0) - (a.finish ?? 0)));
    for (const r of rows) {
      const name = `${r.counts ? '' : '_(' + r.slot + ')_ '}${r.name}${r.inj ? ` (${r.inj})` : ''}`;
      if (r.state === 'off') { md.push(`| ${name} | no game | | | | | |`); continue; }
      if (r.state === 'pre') { md.push(`| ${name} | ${gameText(r)} | ${r.proj ? `proj ${r.proj.mpg}` : ''} | | | | |`); continue; }
      if (r.state === 'dnp') { md.push(`| ${name} | ${gameText(r)} | **${r.box ? r.box.reason : 'inactive'}** | | | ${r.proj ? sgn(-(score0(r))) : ''} | |`); continue; }
      if (r.finish === undefined) { md.push(`| ${name} | ${gameText(r)} | ${r.box.min} | | | | not in projection pool |`); continue; }
      const b = r.box;
      const notes = [b.starter ? '' : 'bench', r.state === 'in' && b.pf >= 4 ? `${b.pf} PF` : '', b.ejected ? 'ejected' : ''].filter(Boolean).join(', ');
      const minCell = r.state === 'post' ? `${b.min} / ${r.proj.mpg}` : `${b.min} (${fmtMin(r.expNow)}) → ${fmtMin(r.finalMin)}`;
      md.push(`| ${name}${notes ? ` _${notes}_` : ''} | ${gameText(r)} | ${minCell} | ${sgn(r.prod)} | ${sgn(r.mins)} | **${sgn(r.finish)}** | ${gapText(r.gaps)} |`);
    }
    md.push('');
  }
  md.push('_MIN (exp) → final: minutes played (expected by now from projected MPG) → projected final minutes (his usual share of what is left). ' +
    'Prod: production vs his projection prorated to minutes played. Mins: value of minutes above/below expectation. ' +
    'Finish = Prod + Mins: projected final game vs a projected game, in 8-cat z units (same scale as the morning report). ' +
    'Over/under: raw counts vs the minutes-prorated projection; FG▲/▼ = shooting impact. Bench/IL rows (with --all) don\'t count this week._');
  return md.join('\n');
}

// A DNP costs the whole projected game: score(nothing) - score(proj)
let SCORE;
function score0(r) { SCORE = SCORE || buildScorer(); return SCORE(r.proj) - SCORE(Object.fromEntries(KEYS.map(k => [k, 0]))); }

async function main() {
  const watch = has('--watch') ? Math.max(15, +opt('--watch', 60) || 60) : 0;
  for (;;) {
    let s;
    try { s = await snapshot(); } catch (e) { console.error(`Live fetch failed: ${e.message}`); if (!watch) process.exit(1); }
    if (s) {
      if (watch) process.stdout.write('\x1b[2J\x1b[H');
      console.log(render(s));
      if (watch && s.counts.in === 0 && s.counts.pre === 0) { console.log('\nAll games final.'); return; }
    }
    if (!watch) return;
    await new Promise(r => setTimeout(r, watch * 1000));
  }
}

if (require.main === module) main();
module.exports = { gameClock, boxAthletes, rate, gapText };
