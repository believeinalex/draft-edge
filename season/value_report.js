const fs = require('fs');
const path = require('path');
const { normName } = require('../engine.js');

/**
 * Booms & busts: season-to-date production vs. draft price.
 *
 * "Earned $" is rank-matched to the draft: the k-th best player by Hashtag
 * Basketball's season-to-date value total (8-cat, no TO) is worth the k-th highest price paid at the draft, and
 * anyone outside the top 180 (the number drafted) is worth $0. Surplus = earned − paid.
 *
 * "Volume $" ranks by value total x games played instead, so missed games count
 * against a player (what matters in roto). It is the lens used for team totals.
 *
 * Drafted players whose NBA team hasn't played yet are left out. Drafted players
 * whose team has played but who haven't (injured or benched) earn $0.
 *
 * Usage: node season/value_report.js [count]   (reads season/league.json and stats/latest.json)
 */

const NBA_TEAM_ALIASES = { SAS: 'SA', PHX: 'PHO', NYK: 'NY', GSW: 'GS', NOP: 'NO' };
const normTeam = t => NBA_TEAM_ALIASES[t] || t;

function valueReport(league, stats) {
  const prices = league.draft.map(p => p.price).sort((a, b) => b - a);
  const ranked = [...stats.players].sort((a, b) => b.valueTotal - a.valueTotal);
  const earnedByName = new Map(ranked.map((p, i) => [normName(p.name), i < prices.length ? prices[i] : 0]));
  const byVolume = [...stats.players].sort((a, b) => b.valueTotal * b.gp - a.valueTotal * a.gp);
  const volumeOf = new Map(byVolume.map((p, i) => [p, i < prices.length ? prices[i] : 0]));
  const teamsPlayed = new Set(stats.players.map(p => p.nbaTeam));

  const owners = new Map();
  for (const t of league.teams) for (const r of t.roster) owners.set(normName(r.name), t.name);

  const rows = [];
  const waiting = [];
  const allRostered = league.teams.flatMap(t => t.roster.map(r => ({ ...r, owner: t.name })));
  const drafted = new Map(league.draft.map(d => [normName(d.name), d]));
  const seen = new Set();
  for (const r of [...league.draft.map(d => ({ ...d, owner: d.team, draftedBy: d.team })), ...allRostered.filter(r => r.acquired !== 'draft')]) {
    const key = normName(r.name);
    if (seen.has(key)) continue;
    seen.add(key);
    const line = r.stats || allRostered.find(a => normName(a.name) === key && a.stats)?.stats;
    const statLine = stats.players.find(p => line && p.rank === line.rank);
    if (!statLine && !teamsPlayed.has(normTeam(r.nbaTeam))) {
      waiting.push(r.name);
      continue;
    }
    const d = drafted.get(key);
    const paid = d ? d.price : 0;
    const earned = statLine ? earnedByName.get(normName(statLine.name)) : 0;
    rows.push({
      name: r.name,
      draftedBy: d ? d.team : null,
      owner: owners.get(key) || 'free agent',
      paid,
      earned,
      surplus: earned - paid,
      earnedVol: statLine ? volumeOf.get(statLine) : 0,
      gp: statLine ? statLine.gp : 0,
      valueRank: statLine ? statLine.rank : null,
      valueTotal: statLine ? statLine.valueTotal : null,
      line: statLine
    });
  }
  return { rows, waiting, gamesMax: Math.max(...stats.players.map(p => p.gp)) };
}

// Summary of a group of picks (volume $). Net surplus alone flatters cheap picks: a $2 pick can lose
// at most $2, so ten misses are erased by one hit. Hence the rate (earned per $1 paid), the hit and
// zero counts, the median, and the net without the group's single best pick.
function groupStats(label, xs) {
  const paid = xs.reduce((s, r) => s + r.paid, 0), earned = xs.reduce((s, r) => s + r.earnedVol, 0);
  const sorted = [...xs].sort((a, b) => b.surplusVol - a.surplusVol), best = sorted[0] || null;
  const mid = [...xs].map((r) => r.earnedVol).sort((a, b) => a - b);
  return {
    label, n: xs.length, paid, earned, net: earned - paid,
    rate: paid ? earned / paid : null,
    perPick: xs.length ? (earned - paid) / xs.length : 0,
    hits: xs.filter((r) => r.earnedVol >= r.paid).length,
    zeros: xs.filter((r) => r.earnedVol === 0).length,
    medianEarned: mid.length ? mid[Math.floor((mid.length - 1) / 2)] : 0,
    netWithoutBest: best ? earned - paid - best.surplusVol : 0,
    best: best ? { name: best.name, paid: best.paid, earnedVol: best.earnedVol } : null
  };
}

const SEASON_AGE_DATE = '2027-02-01';
function loadBio() {
  const f = path.join(__dirname, 'player_ages.json');
  if (!fs.existsSync(f)) return null;
  return JSON.parse(fs.readFileSync(f, 'utf8')).players;
}
function ageOn(dob, onIso) {
  if (!dob) return null;
  const [y, m, d] = dob.split('-').map(Number), [Y, M, D] = onIso.split('-').map(Number);
  return Y - y - (M < m || (M === m && D < d) ? 1 : 0);
}

// Draft retro by drafting team: every pick is credited to the team that drafted
// him, even if he was later traded or dropped.
function draftRetro(league, stats) {
  const { rows } = valueReport(league, stats);
  const picks = rows.filter((r) => r.draftedBy).map((r) => ({ ...r, surplusVol: r.earnedVol - r.paid }));
  const teams = league.teams.map((t) => {
    const mine = picks.filter((r) => r.draftedBy === t.name).sort((a, b) => b.surplusVol - a.surplusVol);
    const sum = (k) => mine.reduce((s, r) => s + r[k], 0);
    return {
      team: t.name, picks: mine.length, paid: sum('paid'), earned: sum('earned'), earnedVol: sum('earnedVol'),
      surplus: sum('earned') - sum('paid'), surplusVol: sum('earnedVol') - sum('paid'),
      best: mine[0] || null, worst: mine[mine.length - 1] || null
    };
  }).sort((a, b) => b.surplusVol - a.surplusVol);
  const brackets = [[50, Infinity, '$50+'], [30, 49, '$30-49'], [15, 29, '$15-29'], [5, 14, '$5-14'], [0, 4, '$1-4']]
    .map(([lo, hi, label]) => groupStats(label, picks.filter((r) => r.paid >= lo && r.paid <= hi)));
  // Age and year-in-NBA groups need season/player_ages.json (npm run ages). Age is NBA season age,
  // on Feb 1, 2027. Year in NBA is ESPN's experience count, where 0 means a rookie (year 1).
  const bio = loadBio();
  let ageGroups = null, yearGroups = null;
  if (bio) {
    for (const r of picks) {
      const b = bio[normName(r.name)] || {};
      r.age = ageOn(b.dob, SEASON_AGE_DATE);
      r.nbaYear = b.exp == null ? null : Math.max(1, b.exp);
    }
    const groups = (key, defs) => {
      const gs = defs.map(([lo, hi, label]) => groupStats(label, picks.filter((r) => r[key] != null && r[key] >= lo && r[key] <= hi)));
      gs.missing = picks.filter((r) => r[key] == null).map((r) => r.name);
      return gs;
    };
    ageGroups = groups('age', [[0, 23, '23 and under'], [24, 29, '24-29'], [30, Infinity, '30+']]);
    yearGroups = groups('nbaYear', [[1, 1, 'Rookies'], [2, 3, 'Years 2-3'], [4, 6, 'Years 4-6'], [7, 9, 'Years 7-9'], [10, Infinity, 'Year 10+']]);
  }
  return { picks, teams, brackets, ageGroups, yearGroups };
}

function fmtLine(p) {
  if (!p) return 'DNP';
  return `${p.pts}p ${p.treb}r ${p.ast}a ${p.stl}s ${p.blk}b ${p.tpm}3pm, ${p.fgm}/${p.fga} FG, ${p.ftm}/${p.fta} FT`;
}

function main() {
  const league = require(path.join(__dirname, 'league.json'));
  const stats = require(path.join(__dirname, '..', 'stats', 'latest.json'));
  const n = parseInt(process.argv[2], 10) || 10;
  const { rows, waiting } = valueReport(league, stats);
  const mark = r => (r.owner === league.myTeam ? '*' : (league.managedTeams || []).includes(r.owner) ? '+' : ' ');
  const show = (title, list) => {
    console.log(`\n${title}`);
    console.log('   Player                     Paid  Earned  Surplus  VRk  Owner                       Line');
    for (const r of list) {
      const owner = r.draftedBy && r.draftedBy !== r.owner ? `${r.owner} (via ${r.draftedBy})` : r.owner;
      console.log(`${mark(r)}  ${r.name.padEnd(25).slice(0, 25)} ${('$' + r.paid).padStart(5)} ${('$' + r.earned).padStart(7)} ` +
        `${((r.surplus >= 0 ? '+' : '') + r.surplus).padStart(8)}  ${String(r.valueRank ?? '-').padStart(4)}  ${owner.padEnd(27)} ${fmtLine(r.line)}`);
    }
  };
  console.log(`Stats as of ${stats.asOf}. Earned $ = draft price at the same rank as Hashtag Basketball season-to-date value (* mine, + managed).`);
  const draftedRows = rows.filter(r => r.draftedBy);
  show(`Top ${n} booms (drafted players):`, [...draftedRows].sort((a, b) => b.surplus - a.surplus).slice(0, n));
  show(`Top ${n} busts (drafted players):`, [...draftedRows].sort((a, b) => a.surplus - b.surplus).slice(0, n));
  const { teams, brackets } = draftRetro(league, stats);
  const sg = (x) => (x >= 0 ? '+' : '') + x;
  console.log('\nDraft retro by drafting team (volume $ = value x games, rank-matched to draft prices):');
  console.log('   Team                            Paid  Volume  Surplus  Per-game surplus  Best / worst buy');
  for (const t of teams) {
    console.log(`${t.team === league.myTeam ? '*' : (league.managedTeams || []).includes(t.team) ? '+' : ' '}  ${t.team.padEnd(30).slice(0, 30)} ${('$' + t.paid).padStart(5)} ${('$' + t.earnedVol).padStart(7)} ${sg(t.surplusVol).padStart(8)} ${sg(t.surplus).padStart(17)}  ` +
      `${t.best.name} $${t.best.paid}->$${t.best.earnedVol} / ${t.worst.name} $${t.worst.paid}->$${t.worst.earnedVol}`);
  }
  const pct = (x) => (x == null ? '-' : Math.round(x * 100) + '%');
  const groupTable = (title, gs) => {
    console.log(`\n${title}`);
    console.log('   Group            Picks   Paid  Earned  Per $1   Net  Per pick  Paid off  Earned $0  Median  Net w/o best pick');
    for (const g of gs) console.log(`   ${g.label.padEnd(16)} ${String(g.n).padStart(5)} ${('$' + g.paid).padStart(6)} ${('$' + g.earned).padStart(7)} ${pct(g.rate).padStart(7)} ${sg(g.net).padStart(5)} ${sg(+g.perPick.toFixed(1)).padStart(9)} ${(g.hits + '/' + g.n).padStart(9)} ${String(g.zeros).padStart(10)} ${('$' + g.medianEarned).padStart(7)}  ${sg(g.netWithoutBest)}${g.best ? ` (best: ${g.best.name} $${g.best.paid}->$${g.best.earnedVol})` : ''}`);
  };
  const { ageGroups, yearGroups } = draftRetro(league, stats);
  groupTable('By price paid (volume $):', brackets);
  if (ageGroups) {
    groupTable(`By age on ${SEASON_AGE_DATE}:`, ageGroups);
    if (ageGroups.missing.length) console.log(`No birthdate: ${ageGroups.missing.join(', ')}`);
    groupTable('By year in the NBA (rookies = year 1):', yearGroups);
    if (yearGroups.missing.length) console.log(`No NBA experience: ${yearGroups.missing.join(', ')}`);
  } else console.log('\nBy age: no season/player_ages.json yet (npm run ages).');
  const pickups = rows.filter(r => !r.draftedBy).sort((a, b) => b.earned - a.earned);
  if (pickups.length) show('Post-draft pickups:', pickups);
  if (waiting.length) console.log(`\nNot yet played (team hasn't played): ${waiting.join(', ')}`);
}

if (require.main === module) main();

module.exports = { valueReport, draftRetro };
