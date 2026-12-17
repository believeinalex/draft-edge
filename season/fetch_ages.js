const fs = require('fs');
const path = require('path');
const { normName } = require('../engine.js');

/**
 * Birthdates and NBA experience for every NBA player from ESPN team rosters, saved to
 * season/player_ages.json as { asOf, source, players: { "<normalized name>": { name, dob, exp } } }.
 * exp is ESPN's experience.years: the player's season number in the NBA this season, except that
 * ESPN shows rookies as 0 (in 2026-27 every drafted 2026 rookie had 0 and nobody had 1).
 * Used by the draft retro's age and year-in-NBA groups (season/value_report.js). Existing entries are kept, so a player who has since been
 * waived keeps his birthdate. Run once a season, or again if drafted players show up as missing.
 *
 * Usage: npm run ages
 */

const API = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba';
const OUT = path.join(__dirname, 'player_ages.json');

async function getJson(url, tries = 3) {
  let err;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return await r.json();
    } catch (e) { err = e; await new Promise(r => setTimeout(r, 400 * (i + 1))); }
  }
  throw err;
}

async function main() {
  const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : { players: {} };
  const players = { ...prev.players };
  const teams = ((await getJson(`${API}/teams`)).sports?.[0]?.leagues?.[0]?.teams || []).map(t => t.team);
  if (!teams.length) throw new Error('ESPN returned no teams');
  let found = 0;
  for (const t of teams) {
    const roster = await getJson(`${API}/teams/${t.id}/roster`);
    // NBA rosters come back as a flat list; some sports group them by position.
    const athletes = (roster.athletes || []).flatMap(a => (a.items ? a.items : [a]));
    for (const a of athletes) {
      if (!a.displayName || !a.dateOfBirth) continue;
      const exp = a.experience && Number.isFinite(a.experience.years) ? a.experience.years : null;
      players[normName(a.displayName)] = { name: a.displayName, dob: a.dateOfBirth.slice(0, 10), exp, espnId: a.id ? String(a.id) : undefined };
      found++;
    }
  }
  const sorted = Object.fromEntries(Object.entries(players).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(OUT, JSON.stringify({ asOf: new Date().toISOString().slice(0, 10), source: 'ESPN team rosters', players: sorted }, null, 2) + '\n');
  const league = require(path.join(__dirname, 'league.json'));
  const missing = league.draft.filter(d => !sorted[normName(d.name)]).map(d => d.name);
  console.log(`Saved ${Object.keys(sorted).length} birthdates and NBA experience (${found} from ${teams.length} rosters) to season/player_ages.json.`);
  if (missing.length) console.log(`Drafted players with no birthdate (left out of the age groups): ${missing.join(', ')}`);
}

main().catch(e => { console.error(`Age fetch failed: ${e.message}`); process.exit(1); });
