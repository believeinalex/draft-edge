const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { dailyTotals } = require('../season/viz/daily_totals.js');

test('dailyTotals fills only missing dates, and only from exact rebuilds', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-'));
  const now = { fgPct: 0.47, ftPct: 0.8, tpm: 10, pts: 100, treb: 40, ast: 20, stl: 5, blk: 4 };
  const rep = (date, extra = {}, md = '') => {
    fs.writeFileSync(path.join(dir, `${date}.json`), JSON.stringify({ base: '2026-12-21', statsThrough: date, teams: [{ name: 'A', gpNow: 9, now }], ...extra }));
    fs.writeFileSync(path.join(dir, `${date}.md`), md);
  };
  rep('2026-12-21', { exact: true });                                    // Yahoo file exists
  rep('2026-12-22', {}, 'are rebuilt exactly from box scores and');      // before the flag
  rep('2026-12-23', { exact: false }, 'rebuilt exactly from box scores'); // the flag wins
  rep('2026-12-24', {}, 'rebuilt from player stats');                    // fallback
  rep('2026-12-25', { exact: true, statsThrough: '2026-12-24' });        // stale stats
  rep('2026-12-26', { exact: true });
  const out = dailyTotals(dir, ['2026-12-21']);
  fs.rmSync(dir, { recursive: true });
  assert.deepStrictEqual(out.map((d) => d.asOf), ['2026-12-22', '2026-12-26']);
  assert.deepStrictEqual(out[0].teams[0], { team: 'A', yahooRank: null, gp: 9, ...now });
});
