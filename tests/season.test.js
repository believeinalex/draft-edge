const test = require('node:test');
const assert = require('node:assert/strict');
const { parseDraft, rotoPoints } = require('../season/build_season.js');

test('parseDraft reads Yahoo draft-results lines, including hyphenated and emoji team names', () => {
  const text = [
    '1.\tNikola Jokić (DEN - C)\t$90\tHerb\'s Astonishing Team',
    '20.\tKarl-Anthony Towns (NYK - PF,C)\t$52\tThe New Day Co-op',
    '9.\tCade Cunningham (DET - PG,SG)\t$66\tthe tinkerballers 🧚🏼‍♀️🌸🎀'
  ].join('\n');
  const { picks, unmatched } = parseDraft(text);
  assert.equal(picks.length, 3);
  assert.equal(unmatched.length, 0);
  assert.deepEqual(picks[1].pos, ['PF', 'C']);
  assert.equal(picks[1].team, 'The New Day Co-op');
  assert.equal(picks[2].team, 'the tinkerballers 🧚🏼‍♀️🌸🎀');
  assert.equal(picks[0].price, 90);
  assert.ok(picks.every(p => p.rk));
});

test('rotoPoints awards N..1 per category and splits ties', () => {
  const base = { fgPct: 0.5, ftPct: 0.8, tpm: 100, pts: 1000, treb: 500, ast: 300, stl: 80, blk: 50 };
  const teams = [
    { projTotals: { ...base, pts: 2000 } },
    { projTotals: { ...base, pts: 1500 } },
    { projTotals: { ...base, pts: 1000 } }
  ];
  rotoPoints(teams);
  assert.equal(teams[0].projRoto.pts, 3);
  assert.equal(teams[2].projRoto.pts, 1);
  assert.equal(teams[0].projRoto.fgPct, 2); // three-way tie -> (1+2+3)/3
  assert.equal(teams[0].projRank, 1);
});

test('applyTransactions handles add/drops, two-way trades, and counts acquisitions', () => {
  const { applyTransactions } = require('../season/build_season.js');
  const mk = (name) => ({ name, rk: null, pos: ['PG'], price: 1, acquired: 'draft' });
  const teams = [
    { name: 'A', acquisitions: 0, roster: [mk('Jakob Poeltl'), mk('Kevin Love')] },
    { name: 'B', acquisitions: 0, roster: [mk('Kevin Porter Jr.')] }
  ];
  applyTransactions(teams, [
    { date: '2026-10-21 04:06', type: 'add_drop', team: 'A',
      add: [{ name: 'Santi Aldama', nbaTeam: 'DAL', pos: ['PF'], via: 'Waiver' }],
      drop: [{ name: 'Kevin Love' }] },
    { date: '2026-10-20 07:41', type: 'trade', moves: [
      { name: 'Kevin Porter Jr.', to: 'A' },
      { name: 'Jakob Poeltl', to: 'B' }
    ] }
  ]);
  assert.deepEqual(teams[0].roster.map(r => r.name).sort(), ['Kevin Porter Jr.', 'Santi Aldama']);
  assert.deepEqual(teams[1].roster.map(r => r.name), ['Jakob Poeltl']);
  assert.equal(teams[0].acquisitions, 1);
  assert.equal(teams[1].acquisitions, 0);
  assert.equal(teams[1].roster[0].acquired, 'trade');
  assert.throws(() => applyTransactions(teams, [
    { date: '2026-10-22', type: 'add_drop', team: 'B', add: [], drop: [{ name: 'Nobody Real' }] }
  ]), /not on B's roster/);
});

test('parseStatsText handles rank moves, blank positions, shooting splits and duplicate rows', () => {
  const { parseStatsText } = require('../stats/parse_stats.js');
  const text = [
    'R#\tPLAYER\tPOS\tTEAM\tGP\tMPG\tFG%\tFT%\t3PM\tPTS\tTREB\tAST\tSTL\tBLK\tTOTAL',
    '5  2\tPaolo Banchero\tPF\tORL\t1\t41.2\t0.833(10.0/12.0)\t0.750(12.0/16.0)\t3.0\t35.0\t7.0\t10.0\t1.0\t0.0\t13.37',
    '1\tAnthony Edwards\tPG,SG\tMIN\t1\t32.6\t0.552(16.0/29.0)\t0.800(4.0/5.0)\t9.0\t45.0\t10.0\t3.0\t2.0\t1.0\t18.33',
    '130  9\tTobe Awaka\t \tCHI\t1\t14.2\t1.000(1.0/1.0)\t0.000(0.0/0.0)\t0.0\t2.0\t7.0\t2.0\t1.0\t1.0\t3.23',
    '301  15\tChaney Johnson\tPF\tBKN\t2\t5.0\t0.000(0.0/1.0)\t0.000(0.0/0.0)\t0.0\t0.0\t1.0\t0.0\t0.0\t0.0\t-2.49',
    '302  14\tChaney Johnson\tPF\tBKN\t2\t5.0\t0.000(0.0/1.0)\t0.000(0.0/0.0)\t0.0\t0.0\t1.0\t0.0\t0.0\t0.0\t-2.49'
  ].join('\n');
  const { players, duplicates } = parseStatsText(text);
  assert.equal(players.length, 4);
  assert.deepEqual(duplicates, ['Chaney Johnson']);
  assert.equal(players[0].rank, 5);
  assert.equal(players[0].rankMove, 2);
  assert.equal(players[0].rankMoveSigned, false);
  assert.equal(players[0].fgm, 10);
  assert.equal(players[0].fta, 16);
  assert.equal(players[1].rankMove, null);
  assert.deepEqual(players[2].pos, []);
  assert.equal(players[3].valueTotal, -2.49);
});

test('attachSeasonStats does not fuzzy-match a different player on another team', () => {
  const { attachSeasonStats } = require('../season/build_season.js');
  const line = (name, nbaTeam, pts) => ({ name, nbaTeam, gp: 1, pts, fgm: 1, fga: 2, ftm: 1, fta: 1, tpm: 0, treb: 0, ast: 0, stl: 0, blk: 0 });
  const teams = [{ name: 'A', roster: [
    { name: 'Cameron Johnson', nbaTeam: 'DEN' },
    { name: 'Luka Dončić', nbaTeam: 'LAL' }
  ] }];
  const fa = attachSeasonStats(teams, [line('Chaney Johnson', 'BKN', 0), line('Luka Doncic', 'LAL', 28)]);
  assert.equal(teams[0].roster[0].stats, null);
  assert.equal(teams[0].roster[1].stats.pts, 28);
  assert.equal(teams[0].actualTotals.pts, 28);
  assert.deepEqual(fa.map(p => p.name), ['Chaney Johnson']);
});

test('parseLineupText reads slots, status tags, games today and a block with no team name', () => {
  const { parseLineupText } = require('../season/parse_lineups.js');
  const text = [
    'Pos', 'Player',
    'PG\t', 'Keyonte GeorgeNew Player Note', 'UTA - PG,SG',
    'Finn will cook Burt ', 'Pos', 'Player',
    'SG\t', 'Donovan MitchellPlayer Note', 'CLE - PG,SG', '7:00 pm @ PHI',
    'BN\t', 'Kevin LoveNANo new player Notes', 'UTA - PF,C',
    'IL\t', 'Jusuf NurkićONo new player Notes', 'UTA - C'
  ].join('\n');
  const blocks = parseLineupText(text);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].team, null);
  assert.equal(blocks[0].players[0].name, 'Keyonte George');
  assert.equal(blocks[1].team, 'Finn will cook Burt');
  assert.deepEqual(blocks[1].players.map(p => [p.slot, p.name, p.status]), [
    ['SG', 'Donovan Mitchell', null], ['BN', 'Kevin Love', 'NA'], ['IL', 'Jusuf Nurkić', 'O']
  ]);
  assert.equal(blocks[1].players[0].gameToday, '7:00 pm @ PHI');
});

test('attachLineups infers a missing team name, expands abbreviations and flags unlogged differences', () => {
  const { attachLineups } = require('../season/build_season.js');
  const r = name => ({ name });
  const nine = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8'].map(r);
  const teams = [
    { name: 'Maru', roster: [r('Nickeil Alexander-Walker'), ...nine], moveLog: [] },
    { name: 'Kid Team', roster: [r('Malik Monk'), r('Ghost Player'), ...nine.map(p => r('F' + p.name))],
      moveLog: [{ name: 'Malik Monk', dir: 'in' }, { name: 'Kevin Love', dir: 'out' }] }
  ];
  const lp = (name, slot = 'Util') => ({ slot, name, status: null, gameToday: null });
  const issues = attachLineups(teams, { asOf: '2026-10-22', teams: [
    { team: null, players: [lp('N. Alexander-Walker'), ...nine.map(p => lp(p.name))] },
    { team: 'Kid Team', players: [lp('Kevin Love', 'BN'), ...nine.map(p => lp('F' + p.name))] }
  ] });
  assert.equal(teams[0].lineup.teamNameInferred, true);
  assert.equal(teams[0].roster[0].thisWeek.slot, 'Util');
  assert.deepEqual(teams[1].pendingIn, ['Malik Monk', 'Ghost Player']);
  assert.deepEqual(teams[1].pendingOut, ['Kevin Love']);
  assert.equal(issues.length, 1);
  assert.match(issues[0], /Ghost Player/);
});

test('valueReport rank-matches earned $ to draft prices and skips teams that have not played', () => {
  const { valueReport } = require('../season/value_report.js');
  const line = (rank, name, nbaTeam, valueTotal) => ({ rank, name, nbaTeam, valueTotal, gp: 1 });
  const stats = { players: [line(1, 'Cheap Star', 'BOS', 10), line(2, 'Pricey Flop', 'LAL', 1)] };
  const draft = [
    { name: 'Pricey Flop', nbaTeam: 'LAL', price: 50, team: 'A' },
    { name: 'Cheap Star', nbaTeam: 'BOS', price: 2, team: 'B' },
    { name: 'Hurt Guy', nbaTeam: 'LAL', price: 20, team: 'A' },
    { name: 'Idle Guy', nbaTeam: 'DEN', price: 30, team: 'B' }
  ];
  const roster = (team, names) => ({ name: team, roster: names.map(n => {
    const d = draft.find(x => x.name === n);
    const s = stats.players.find(p => p.name === n);
    return { name: n, nbaTeam: d.nbaTeam, acquired: 'draft', stats: s ? { rank: s.rank } : null };
  }) });
  const league = { draft, teams: [roster('A', ['Pricey Flop', 'Hurt Guy']), roster('B', ['Cheap Star', 'Idle Guy'])] };
  const { rows, waiting } = valueReport(league, stats);
  const by = n => rows.find(r => r.name === n);
  assert.equal(by('Cheap Star').earned, 50);   // best performer earns the top price
  assert.equal(by('Cheap Star').surplus, 48);
  assert.equal(by('Pricey Flop').earned, 30);  // second-best earns the second price
  assert.equal(by('Hurt Guy').earned, 0);      // team played, he didn't
  assert.deepEqual(waiting, ['Idle Guy']);     // DEN hasn't played
});

test('fetch_htb tableToText matches the pasted format, with signed rank moves and full names', () => {
  const { tableToText, formFields } = require('../stats/fetch_htb.js');
  const { parseStatsText } = require('../stats/parse_stats.js');
  const head = ['R#', 'PLAYER', 'POS', 'TEAM', 'GP', 'MPG', 'FG%', 'FT%', '3PM', 'PTS', 'TREB', 'AST', 'STL', 'BLK', 'TOTAL'];
  const shoot = (p, m, a) => `<input type="hidden" name="x" value="1" /><span class="float-start">${p}</span> <span class="float-end small">(${m}/${a})</span>`;
  const row = (rankCell, nameCell, pos) => `<tr><td> ${rankCell} </td><td>${nameCell}</td><td>${pos}</td><td>ORL</td><td>1</td><td>41.2</td>` +
    `<td>${shoot('0.833', '10.0', '12.0')}</td><td>${shoot('0.750', '12.0', '16.0')}</td>` +
    ['3.0', '35.0', '7.0', '10.0', '1.0', '0.0', '13.37'].map(v => `<td><span>${v}</span></td>`).join('') + '</tr>';
  const html = `<form><input type="hidden" name="__VIEWSTATE" value="abc" /><input type="checkbox" name="CBTO" checked="checked" />` +
    `<select name="DDSHOW"><option value="200" selected="selected">200</option><option value="900">All</option></select></form>` +
    `<table id="ContentPlaceHolder1_GridView1"><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr>` +
    row('5 <span class="small text-muted"><i class="fa fa-arrow-circle-up"></i> 2</span>',
      '<a id="x_HyperLink1_0" class="d-none">Paolo Banchero</a><a id="x_HyperLinkShort_0">P.Banchero</a>', 'PF') +
    row('6 <span class="small text-muted"><i class="fa fa-arrow-circle-down"></i> 1</span>',
      '<a id="x_HyperLink1_1">Tobe Awaka</a><a id="x_HyperLinkShort_1">T.Awaka</a>', '') +
    '</table>';
  const txt = tableToText(html);
  assert.equal(txt.split('\n')[1], '5  +2\tPaolo Banchero\tPF\tORL\t1\t41.2\t0.833(10.0/12.0)\t0.750(12.0/16.0)\t3.0\t35.0\t7.0\t10.0\t1.0\t0.0\t13.37');
  const { players } = parseStatsText(txt);
  assert.deepEqual(players.map(p => [p.name, p.rankMove, p.rankMoveSigned]), [['Paolo Banchero', 2, true], ['Tobe Awaka', -1, true]]);
  assert.deepEqual(players[1].pos, []);
  const f = formFields(html);
  assert.equal(f.get('__VIEWSTATE'), 'abc');
  assert.equal(f.get('CBTO'), 'on');
  assert.equal(f.get('DDSHOW'), '200');
});

test('attachStandings scores Yahoo category totals into roto points and flags unknown teams', () => {
  const { attachStandings } = require('../season/build_season.js');
  const row = (team, pts, blk) => ({ team, yahooRank: 0, gp: 9, fgPct: 0.45, ftPct: 0.8, tpm: 10, pts, treb: 50, ast: 30, stl: 10, blk });
  const teams = [{ name: 'A' }, { name: 'B' }];
  const unknown = attachStandings(teams, { teams: [row('A', 200, 5), row('B', 150, 9), row('Ghost', 1, 1)] });
  assert.deepEqual(unknown, ['Ghost']);
  assert.equal(teams[0].realRoto.pts, 2);
  assert.equal(teams[1].realRoto.blk, 2);
  assert.equal(teams[0].realRoto.fgPct, 1.5); // tie
  assert.equal(teams[0].realRoto.total, teams[1].realRoto.total);
});

test('parseInjuries reads name, team, positions, note and status from Yahoo injury rows', () => {
  const { parseInjuries } = require('../season/fetch_injuries.js');
  const row = (name, teamPos, note, status) => `<tr><td class="player"><div><a class="Nowrap name F-link playernote" href="#" title="${name}">${name}</a>` +
    `<span class="ysf-player-status"><span>${status}</span></span></div><div>${teamPos}</div></td><td>${note}</td><td>${status}</td></tr>`;
  const html = '<table><tr><th>Player</th><th>Note</th><th>Status</th></tr>' +
    row('Cameron Johnson', 'DEN - SF,PF', 'Ankle', 'O') + row('Kristaps Porziņģis', 'GSW - C', 'Illness', 'Q') + '</table>';
  const players = parseInjuries(html);
  assert.deepEqual(players[0], { name: 'Cameron Johnson', nbaTeam: 'DEN', pos: ['SF', 'PF'], note: 'Ankle', status: 'O' });
  assert.equal(players[1].name, 'Kristaps Porziņģis');
  assert.throws(() => parseInjuries('<html></html>'), /No injury rows/);
});

test('morning report: gameLines differences snapshots into whole-number box scores; scorer ranks a big game above an average one', () => {
  const { gameLines, buildScorer, mondayOf } = require('../season/morning_report.js');
  const prev = { players: [{ name: 'A', gp: 1, fgm: 5, fga: 10, ftm: 2, fta: 2, tpm: 1, pts: 13, treb: 4, ast: 3, stl: 1, blk: 0 }] };
  const cur = { players: [
    { name: 'A', gp: 2, fgm: 7.5, fga: 14, ftm: 3.5, fta: 4, tpm: 1.5, pts: 20, treb: 6.5, ast: 4, stl: 1, blk: 0.5 },
    { name: 'B', gp: 1, fgm: 3, fga: 9, ftm: 0, fta: 0, tpm: 0, pts: 6, treb: 2, ast: 1, stl: 0, blk: 0 }
  ] };
  const lines = gameLines(prev, cur);
  assert.deepEqual([lines.get('a').pts, lines.get('a').fgm, lines.get('a').fga, lines.get('a').games], [27, 10, 18, 1]);
  assert.equal(lines.get('b').pts, 6);
  const score = buildScorer();
  const big = { fgm: 12, fga: 20, ftm: 8, fta: 8, tpm: 4, pts: 36, treb: 10, ast: 8, stl: 2, blk: 1 };
  const meh = { fgm: 3, fga: 9, ftm: 0, fta: 0, tpm: 0, pts: 6, treb: 2, ast: 1, stl: 0, blk: 0 };
  assert.ok(score(big) > score(meh));
  assert.equal(mondayOf('2026-10-25'), '2026-10-19');
  assert.equal(mondayOf('2026-10-26'), '2026-10-26');
});

test('morning report: traded players keep counting for their locked-lineup team; abbreviations expand; cut-off lineups fill', () => {
  const { activeLineups } = require('../season/morning_report.js');
  const r = (name, acquired = 'draft') => ({ name, acquired });
  const league = { teams: [
    { name: 'Finn', roster: [r('Amen Thompson', 'trade'), r('Trae Young')], pendingOut: ['Donovan Mitchell'], lineup: {} },
    { name: 'Maru', roster: [r('Nickeil Alexander-Walker')], lineup: { teamNameInferred: true } },
    { name: 'Cole', roster: [r('Jalen Brunson'), r('Tyler Herro'), r('Bronny James')], lineup: {} }
  ] };
  const lp = (name, slot = 'Util') => ({ name, slot });
  const snap = { teams: [
    { team: 'Finn', players: [lp('Trae Young'), lp('Donovan Mitchell'), lp('Amen Thompson', 'BN'), ...Array(7).fill(0).map((_, i) => lp('F' + i))] },
    { team: null, players: [lp('N. Alexander-Walker'), ...Array(8).fill(0).map((_, i) => lp('M' + i))] },
    { team: 'Cole', players: [lp('Jalen Brunson')] }
  ] };
  const proj = new Map([['tyler herro', { totalZ: 3 }], ['bronny james', { totalZ: -2 }]]);
  const out = activeLineups(league, snap, proj);
  const names = t => out.get(t).players.map(p => p.name);
  assert.ok(names('Finn').includes('Donovan Mitchell'));   // traded away mid-week, still locked in Finn's lineup
  assert.ok(!names('Finn').includes('Amen Thompson'));     // benched in the locked lineup
  assert.ok(names('Maru').includes('Nickeil Alexander-Walker'));
  assert.deepEqual(names('Cole'), ['Jalen Brunson', 'Tyler Herro', 'Bronny James']);
  assert.equal(out.get('Cole').estimated, true);
});

test('news digest: canonTeam maps ESPN abbreviations and diffInjuries finds new, changed and cleared players', () => {
  const { canonTeam, diffInjuries, brief } = require('../season/fetch_news.js');
  assert.equal(canonTeam('NO'), 'NOP');
  assert.equal(canonTeam('WSH'), 'WAS');
  assert.equal(canonTeam('BOS'), 'BOS');
  const p = (name, status, extra = {}) => ({ name, status, returnDate: null, shortComment: '', ...extra });
  const prev = [p('A One', 'Out'), p('B Two', 'Day-To-Day'), p('C Three', 'Out')];
  const cur = [p('A One', 'Day-To-Day'), p('B Two', 'Day-To-Day'), p('D Four', 'Out')];
  const changes = diffInjuries(prev, cur, () => true);
  assert.deepEqual(changes.map(c => `${c.kind}:${(c.now || c.was).name}`).sort(), ['changed:A One', 'cleared:C Three', 'new:D Four']);
  assert.equal(diffInjuries(prev, cur, k => k === 'b two').length, 0);
  assert.ok(brief('One. '.repeat(200)).length < 450);
});

test('team coverage: parseRss strips the outlet suffix and mentionsOf avoids shared-surname false positives', () => {
  const { parseRss, mentionsOf } = require('../season/team_coverage.js');
  const xml = '<rss><channel><item><title>Bey scores 25 &amp; wins - NBA.com</title><source url="x">NBA.com</source><link>https://e.x/1</link><pubDate>Sun, 01 Nov 2026 01:39:00 GMT</pubDate></item></channel></rss>';
  const [item] = parseRss(xml, 'Google News');
  assert.equal(item.title, 'Bey scores 25 & wins');
  assert.equal(item.source, 'NBA.com');
  assert.equal(item.published, '2026-11-01T01:39:00.000Z');
  assert.deepEqual(mentionsOf('Reed Sheppard gets paid', ['Paul Reed']), []);
  assert.deepEqual(mentionsOf('Pistons coach praises Paul Reed', ['Paul Reed']), ['Paul Reed']);
});

test('parseLineupText skips an (Empty) slot instead of starting a new team block', () => {
  const { parseLineupText } = require('../season/parse_lineups.js');
  const text = ['Herb\'s Astonishing Team', '', 'Pos', 'Player', 'SF', 'Jayson TatumNew Player Note', 'BOS - SF,PF', 'PF', '(Empty)', 'C', 'Nikola JokićPlayer Note', 'DEN - C', '9:00 pm vs POR'].join('\n');
  const blocks = parseLineupText(text);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].team, 'Herb\'s Astonishing Team');
  assert.deepEqual(blocks[0].players.map(p => `${p.slot}:${p.name}`), ['SF:Jayson Tatum', 'C:Nikola Jokić']);
});

test('RotoWire feed: parseRotowire reads items and rotowireMarkdown groups managed, rostered and free-agent players', () => {
  const { parseRotowire, rotowireMarkdown } = require('../season/rotowire.js');
  const item = (team, name, head, inj) => `<div class="news-update is-injured"><div class="news-update__top"><img class="news-update__logo" alt="${team}"><div class="news-update__playerhead"><a class="news-update__player-link" href="/x">${name}</a><a class="news-update__headline" href="/y">${head}</a></div></div><div class="news-update__meta"><div class="news-update__pos">G</div><div class="news-update__inj">${inj}</div></div><div class="news-update__timestamp">November 4, 2026</div><div class="news-update__news">News</div><div class="news-update__analysis">Analysis</div></div>`;
  const html = '<html>' + item('CLE', 'Jarrett Allen', 'Exits to locker room', 'Knee') + item('CLE', 'Jarrett Allen', 'Doubtful to return', 'Knee') + item('ORL', 'Free Guy', 'Out', 'Ankle') + item('HOU', 'Reed Sheppard', 'Back tightness', 'Back') + '</html>';
  const items = parseRotowire(html);
  assert.equal(items.length, 4);
  assert.equal(items[0].name, 'Jarrett Allen');
  assert.equal(items[0].injury, 'Knee');
  assert.equal(items[0].team, 'CLE');
  assert.throws(() => parseRotowire('<html></html>'), /layout may have changed/);
  const league = { myTeam: 'Mine', managedTeams: ['Mine', 'Finn'] };
  const owner = new Map([['jarrett allen', 'Cole'], ['reed sheppard', 'Finn']]);
  const md = rotowireMarkdown(items, league, owner);
  const managed = md.split('**Other rostered players**')[0];
  assert.ok(managed.includes('Reed Sheppard'));
  assert.ok(!managed.includes('Jarrett Allen'));
  assert.equal((md.match(/\*\*Jarrett Allen\*\*/g) || []).length, 1);
  assert.ok(md.split('**Free agents**')[1].includes('Free Guy'));
});

test('trade watch: values each side by play since the trade, charges a 2-for-1 a replacement, and builds a daily net series', () => {
  const { buildTradeWatch, tradeWatchMarkdown, sinceLine } = require('../season/trade_watch.js');
  const mk = (name, gp, perGame, rank = 50) => ({ name, nbaTeam: 'AAA', gp, rank, fgm: 5, fga: 10, ftm: 2, fta: 2, tpm: 1, pts: perGame, treb: 5, ast: 3, stl: 1, blk: 0.5 });
  const snap = (asOf, rows) => ({ asOf, players: rows });
  const free = i => mk(`Free ${i}`, 10, 4, 100 + i);
  const frees = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(free);
  const snapshots = [
    snap('2026-10-27', [mk('Star', 5, 20), mk('Dud One', 5, 10), mk('Dud Two', 5, 10), ...frees]),
    snap('2026-10-28', [mk('Star', 6, 20), mk('Dud One', 6, 10), mk('Dud Two', 6, 10), ...frees]),
    snap('2026-10-29', [mk('Star', 7, 20), mk('Dud One', 7, 10), mk('Dud Two', 7, 10), ...frees])
  ];
  // z-score: points only, so it is easy to reason about
  const score = l => l.pts - 10;
  const transactions = [{ type: 'trade', date: '2026-10-27 14:33', moves: [{ name: 'Star', to: 'Team A' }, { name: 'Dud One', to: 'Team B' }, { name: 'Dud Two', to: 'Team B' }] }];
  const teams = { 'Team A': { name: 'Team A' }, 'Team B': { name: 'Team B' } };
  const run = team => buildTradeWatch({
    watches: [{ id: 'x', label: 'Star for two duds', tradeDate: '2026-10-27 14:33', team }],
    transactions, snapshots, score, findTeam: n => teams[n], ownedKeys: new Set(['star', 'dud one', 'dud two'])
  })[0];
  const a = run('Team A');
  assert.equal(a.baselineDate, '2026-10-27');
  assert.equal(a.got.length, 1);
  assert.equal(a.gave.length, 2);
  // replacement = median of the free agents' z = 4 - 10 = -6; Star: 2 games x (10 - -6) = 32; each dud: 2 x (0 - -6) = 12
  assert.equal(a.replacement, -6);
  assert.equal(a.got[0].games, 2);
  assert.equal(Math.round(a.got[0].value), 32);
  assert.equal(Math.round(a.gaveValue), 24);
  assert.equal(Math.round(a.net), 8);
  // Team B sees the mirror image
  assert.equal(Math.round(run('Team B').net), -8);
  assert.equal(a.series.length, 2);
  assert.equal(Math.round(a.series[0].net), 4);
  const md = tradeWatchMarkdown([a, { label: 'Missing', error: 'No trade' }]).join('\n');
  assert.match(md, /FOMO watch/);
  assert.match(md, /ahead by 8\.0/);
  assert.match(md, /Missing\*\* — No trade/);
  // a player with no games since the baseline contributes nothing
  assert.equal(sinceLine({ gp: 5, fgm: 1, fga: 2, ftm: 0, fta: 0, tpm: 0, pts: 2, treb: 1, ast: 1, stl: 0, blk: 0 }, { gp: 5 }), null);
});

test('season sim: the stronger team wins most seasons, odds add up, remaining moves and Monday math work', () => {
  const { simulateSeason, seasonOddsMarkdown, movesLeft, mondayOf } = require('../season/season_sim.js');
  let seed = 12345;
  const rng = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const mkP = (name, team, pts) => ({ name, team, gp: 80, rk: 1, totalZ: pts / 5, fgm: pts / 2.2, fga: pts / 1.1, ftm: pts / 6, fta: pts / 5, tpm: pts / 10, pts, treb: pts / 4, ast: pts / 5, stl: 1, blk: 1 });
  const P = [];
  const mkTeam = (name, abbr, pts) => {
    const roster = Array.from({ length: 10 }, (_, i) => { const p = mkP(`${name} Guy ${String.fromCharCode(65 + i)}`, abbr, pts); P.push(p); return { name: p.name, nbaTeam: abbr }; });
    return { name, now: { fgPct: 0.45, ftPct: 0.8, tpm: 10, pts: 100, treb: 40, ast: 20, stl: 8, blk: 5 }, gpNow: 10, roster, activeNames: new Set(roster.slice(0, 9).map(r => require('../engine.js').normName(r.name))), movesLeft: 5 };
  };
  const teams = [mkTeam('Alpha', 'AAA', 30), mkTeam('Beta', 'BBB', 12), mkTeam('Gamma', 'CCC', 12)];
  const schedule = { '2026-11-10': [['AAA', 'BBB']], '2026-11-12': [['CCC', 'AAA']], '2026-11-17': [['BBB', 'CCC'], ['AAA', 'BBB']] };
  const res = simulateSeason({ N: 300, rng, today: '2026-11-10', schedule, players: P, stats: [], score: l => l.pts / 10, injuries: new Map(), returns: new Map(), teams });
  assert.equal(res.weeks, 2);
  assert.equal(res.teams.length, 3);
  assert.equal(res.teams[0].name, 'Alpha');
  assert.ok(res.teams[0].first > 0.9, `Alpha should win nearly every time, got ${res.teams[0].first}`);
  assert.ok(Math.abs(res.teams.reduce((s, t) => s + t.first, 0) - 1) < 1e-9);
  assert.equal(res.third, 1);
  const md = seasonOddsMarkdown(res, { myTeam: 'Alpha', managedTeams: ['Alpha'] }, { asOf: '2026-11-09', teams: [{ name: 'Alpha', topThird: 0.5 }] }, 'ESPN').join('\n');
  assert.match(md, /Season odds/);
  assert.match(md, /Alpha \*\*\(you\)\*\*/);
  assert.match(md, /\+\d+ pts/);
  const league = { teams: [{ name: 'New Name', previousNames: ['Old Name'] }, { name: 'Other' }] };
  const left = movesLeft(league, [{ type: 'add_drop', team: 'Old Name', add: [{}, {}] }, { type: 'add_drop', team: 'New Name', add: [{}] }, { type: 'trade', team: 'Other' }]);
  assert.equal(left['New Name'], 15);
  assert.equal(left.Other, 18);
  assert.equal(mondayOf('2026-11-15'), '2026-11-09');
  assert.equal(mondayOf('2026-11-16'), '2026-11-16');
});

test('move watch: add/drop watches follow the pickup until it is cut, ignore pure drops, and keep same-timestamp moves apart', () => {
  const { buildTradeWatch, moveWatchesFor, moveWatchMarkdown } = require('../season/trade_watch.js');
  const mk = (name, gp, pts, rank = 50) => ({ name, nbaTeam: 'AAA', gp, rank, fgm: 5, fga: 10, ftm: 2, fta: 2, tpm: 1, pts, treb: 5, ast: 3, stl: 1, blk: 0.5 });
  const frees = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(i => mk(`Free ${i}`, 10, 4, 100 + i));
  const snap = (asOf, n) => ({ asOf, players: [mk('Added', n, 20), mk('Dropped', n, 10), mk('Other', n, 10), ...frees] });
  const snapshots = [snap('2026-10-27', 5), snap('2026-10-28', 6), snap('2026-10-29', 7), snap('2026-10-30', 8)];
  const transactions = [
    { type: 'add_drop', date: '2026-10-27 08:00', team: 'Team A', add: [{ name: 'Added' }], drop: [{ name: 'Dropped' }] },
    { type: 'add_drop', date: '2026-10-27 08:00', team: 'Team A', add: [{ name: 'Other' }], drop: [] },
    { type: 'add_drop', date: '2026-10-29 09:00', team: 'Team A', add: [], drop: [{ name: 'Added' }] },
    { type: 'add_drop', date: '2026-10-29 10:00', team: 'Team B', add: [{ name: 'Free 1' }], drop: [] }
  ];
  const findTeam = n => ({ 'Team A': { name: 'Team A' }, 'Team B': { name: 'Team B' } })[n];
  const watches = moveWatchesFor('Team A', transactions, findTeam);
  assert.equal(watches.length, 2, 'the pure drop is not a watch');
  const res = buildTradeWatch({ watches, transactions, snapshots, score: l => l.pts - 10, findTeam, ownedKeys: new Set(['added', 'dropped', 'other']) });
  assert.equal(res.length, 2);
  // the two moves share a timestamp but each reads its own transaction
  assert.equal(res[0].got[0].name, 'Added');
  assert.equal(res[1].got[0].name, 'Other');
  // Added was cut on 10-29: counts only games up to that snapshot (2 games), not through today (3)
  assert.equal(res[0].got[0].games, 2);
  assert.equal(res[0].got[0].droppedOn, '2026-10-29');
  // Dropped (10p) keeps counting through today
  assert.equal(res[0].gave[0].games, 3);
  const md = moveWatchMarkdown(res).join('\n');
  assert.match(md, /Move watch/);
  assert.match(md, /cut 10-29/);
});

test('box score parser reads whole-number lines and skips DNPs', () => {
  const { parseSummary, addDays } = require('../season/boxscores.js');
  const labels = ['MIN', 'PTS', 'FG', '3PT', 'FT', 'REB', 'AST', 'TO', 'STL', 'BLK', 'OREB', 'DREB', 'PF', '+/-'];
  const summary = { boxscore: { players: [{ team: { abbreviation: 'NY' }, statistics: [{ labels, athletes: [
    { athlete: { displayName: 'Real Player' }, stats: ['34', '28', '10-20', '3-8', '5-6', '9', '4', '2', '1', '2', '1', '8', '3', '+5'] },
    { athlete: { displayName: 'Bench Guy' }, stats: ['--', '0', '0-0', '0-0', '0-0', '0', '0', '0', '0', '0', '0', '0', '0', '0'] },
    { athlete: { displayName: 'Scratched' }, didNotPlay: true, stats: [] }
  ] }] }] } };
  const rows = parseSummary(summary);
  assert.equal(rows.length, 1);
  assert.deepEqual({ ...rows[0] }, { name: 'Real Player', nbaTeam: 'NY', games: 1, fgm: 10, fga: 20, ftm: 5, fta: 6, tpm: 3, pts: 28, treb: 9, ast: 4, stl: 1, blk: 2 });
  assert.equal(addDays('2026-11-30', 1), '2026-12-01');
});

test('lineup parser skips live and final game status lines', () => {
  const { parseLineupText } = require('../season/parse_lineups.js');
  const text = ['Team A', 'Pos', 'Player', 'PG\t', 'Damian LillardPlayer Note', 'POR - PG', 'Q1 10:12, 4-2 @ MIN *',
    'SG\t', 'Keyonte GeorgeNew Player Note', 'UTA - PG,SG', 'C\t', 'Walker KesslerONew Player Note', 'LAL - C', 'Half, 69-59 vs MEM *',
    'Team B', 'Pos', 'Player', 'PF\t', 'Some GuyPlayer Note', 'DEN - PF', '9:00 pm vs PHX'].join('\n');
  const blocks = parseLineupText(text);
  assert.deepEqual(blocks.map(b => b.team), ['Team A', 'Team B']);
  assert.equal(blocks[0].players.length, 3);
  assert.equal(blocks[0].players[0].gameToday, 'Q1 10:12, 4-2 @ MIN *');
  assert.equal(blocks[0].players[2].status, 'O');
});

test('lineup solver: positions, normal CDF and expected roto points', () => {
  const { phi, feasible, expectedRoto } = require('../season/lineup_solver.js');
  assert.ok(Math.abs(phi(0) - 0.5) < 1e-6);
  assert.ok(Math.abs(phi(1.96) - 0.975) < 1e-3);
  const ok = [['PG'], ['SG'], ['SF', 'PF'], ['PF'], ['C'], ['C'], ['PG'], ['SG'], ['SF']];
  assert.equal(feasible(ok), true);
  assert.equal(feasible([['PG'], ['PG'], ['SF'], ['PF'], ['C'], ['C'], ['PG'], ['PF'], ['SF']]), false, 'nobody can play SG');
  const cat = (mean, sd) => ({ fgPct: { mean, sd }, ftPct: { mean, sd }, tpm: { mean, sd }, pts: { mean, sd }, treb: { mean, sd }, ast: { mean, sd }, stl: { mean, sd }, blk: { mean, sd } });
  const r = expectedRoto(new Map([['A', cat(10, 1e-6)], ['B', cat(5, 1e-6)], ['C', cat(5, 1e-6)]]));
  assert.ok(Math.abs(r.get('A').total - 24) < 1e-6, 'a clear leader gets 3 points in all 8 categories');
  assert.ok(Math.abs(r.get('B').total - 12) < 1e-4, 'two tied teams split: 1.5 each per category');
});

test('countsForStats excludes only the NBA Cup championship game', () => {
  const { countsForStats } = require('../season/boxscores.js');
  const ev = (abbr, headline) => ({ competitions: [{ type: { abbreviation: abbr }, notes: headline ? [{ type: 'event', headline }] : [] }] });
  assert.strictEqual(countsForStats(ev('CC', 'NBA Cup Championship')), false);
  assert.strictEqual(countsForStats(ev('STD', 'NBA Cup Championship')), false);
  assert.strictEqual(countsForStats(ev('STD', 'NBA Cup - Semifinals')), true);
  assert.strictEqual(countsForStats(ev('STD')), true);
  assert.strictEqual(countsForStats({}), true);
});

test('perfect draft: legal nine at auction prices, within budget, checked against brute force', () => {
  const { perfectDraft, bestNine } = require('../season/perfect_draft.js');
  const { feasible, combos } = require('../season/lineup_solver.js');
  const POS = [['PG'], ['SG'], ['SF'], ['PF'], ['C'], ['PG', 'SG'], ['PF', 'C']];
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const players = [], draft = [];
  for (let i = 0; i < 14; i++) {
    const name = `Player ${String.fromCharCode(65 + i)}`, fga = 8 + rnd() * 10, fta = 1 + rnd() * 6;
    players.push({ name, nbaTeam: 'BOS', pos: POS[i % 7], gp: 20 + Math.floor(rnd() * 8), fga, fgm: fga * (0.4 + rnd() * 0.2), fta, ftm: fta * (0.65 + rnd() * 0.25), tpm: rnd() * 4, pts: 8 + rnd() * 20, treb: 2 + rnd() * 9, ast: 1 + rnd() * 7, stl: rnd() * 2, blk: rnd() * 2 });
    draft.push({ name, pos: POS[i % 7], price: i === 0 ? 150 : 1 + Math.floor(rnd() * 30), team: 'T' });
  }
  draft.push({ name: 'Never Played', pos: ['C'], price: 1, team: 'T' });
  const COUNT = ['tpm', 'pts', 'treb', 'ast', 'stl', 'blk'];
  const total = (ps) => { const s = (k) => ps.reduce((t, p) => t + p[k] * p.gp, 0); return { fgPct: s('fgm') / s('fga'), ftPct: s('ftm') / s('fta'), ...Object.fromEntries(COUNT.map((k) => [k, s(k)])) }; };
  const rivals = [0, 1, 2, 3, 4].map((i) => ({ team: 'R' + i, ...total(players.slice(i, i + 9)) }));
  const r = perfectDraft(draft, { asOf: '2026-12-01', players }, rivals);
  const nine = r.roster.filter((p) => p.slot !== 'BN');
  assert.equal(r.roster.length, 12);
  assert.equal(new Set(r.roster.map((p) => p.player)).size, 12);
  assert.ok(feasible(nine.map((p) => p.pos)));
  assert.ok(r.roster.reduce((s, p) => s + p.price, 0) <= 200);
  assert.deepEqual(r.noStats, ['Never Played']);
  const price = new Map(draft.map((d) => [d.name, d.price]));
  let best = 0, bestPts = 0;
  for (const ps of combos(players, 9)) {
    if (ps.reduce((s, p) => s + price.get(p.name), 0) > 197 || !feasible(ps.map((p) => p.pos))) continue;
    const o = total(ps);
    best = Math.max(best, Object.keys(o).reduce((s, k) => s + Math.max(1, 5 - rivals.filter((t) => t[k] > o[k] + 1e-9).length - rivals.filter((t) => Math.abs(t[k] - o[k]) <= 1e-9).length / 2), 0));
    bestPts = Math.max(bestPts, ps.reduce((s, p) => s + p.pts, 0));
  }
  assert.ok(best > 0);
  // The points search is a heuristic; tiny pools like this one leave it little room, so allow one point
  assert.ok(r.points <= best && r.points >= best - 1, `${r.points} vs ${best}`);
  const dp = bestNine(players.map((p) => ({ ...p, price: price.get(p.name) })), (p) => p.pts, 197);
  assert.ok(Math.abs(dp.reduce((s, p) => s + p.pts, 0) - bestPts) < 1e-9);
});
