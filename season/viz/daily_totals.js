const fs = require('fs'), path = require('path');
const COUNTS = ['tpm', 'pts', 'treb', 'ast', 'stl', 'blk'];

/**
 * Daily category totals for dates without a Yahoo standings file, from the morning reports
 * (reports/YYYY-MM-DD.json "now" = latest Yahoo standings plus every game since, from box scores).
 * Only reports rebuilt exactly from ESPN box scores count: the fallback, which differences rounded
 * stat snapshots, can be a point or two off. Same shape as season/standings/*.json.
 */
function isExact(report, md) {
  if (typeof report.exact === 'boolean') return report.exact;
  return /rebuilt exactly from box scores/.test(md); // reports written before the flag existed
}

function dailyTotals(reportsDir, haveDates) {
  const have = new Set(haveDates), out = [];
  for (const f of fs.readdirSync(reportsDir).filter((x) => /^\d{4}-\d\d-\d\d\.json$/.test(x)).sort()) {
    const date = f.slice(0, 10);
    if (have.has(date)) continue;
    let r, md = '';
    try { r = JSON.parse(fs.readFileSync(path.join(reportsDir, f), 'utf8')); } catch (e) { continue; }
    try { md = fs.readFileSync(path.join(reportsDir, `${date}.md`), 'utf8'); } catch (e) { /* flag only */ }
    // statsThrough must be the report's own date, or the totals belong to an earlier day
    if (!r.teams || r.statsThrough !== date || !isExact(r, md)) continue;
    out.push({ asOf: date, base: r.base, rebuilt: true, teams: r.teams.map((t) => {
      const o = { team: t.name, yahooRank: null, gp: t.gpNow, fgPct: t.now.fgPct, ftPct: t.now.ftPct };
      COUNTS.forEach((c) => { o[c] = t.now[c]; });
      return o;
    }) });
  }
  return out;
}

module.exports = { dailyTotals };
