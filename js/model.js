// Data model and stats. Pure functions: no DOM, no storage.
//
// data = { version, players: [{id, name}], games: [game], session, live: draft | null }
// session = { start, teams, location? } | null: same teams until it ends; live is its current game
// game = { id, start, end, teams: [[playerId, playerId], [..]], score: [n, n], location? }
// A draft is a game still being filled in: slots may be null, scores ''.

export const VERSION = 1;
export const emptyData = () => ({ version: VERSION, players: [], games: [], session: null, live: null });

export const newId = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

export const newDraft = (start, teams) =>
  ({ id: newId(), start, end: null, teams: teams.map(t => [...t]), score: ['', ''] });

const nameKey = name => name.trim().toLowerCase();

// Why `name` can't be used, or ''. `exceptId` is the player being renamed.
export function nameProblem(players, name, exceptId = null) {
  if (!name.trim()) return 'Enter a name.';
  if (players.some(p => p.id !== exceptId && nameKey(p.name) === nameKey(name))) {
    return `${name.trim()} is already on the list.`;
  }
  return '';
}

// Older games have no location. Leave the key out: Firestore refuses undefined.
const withLocation = (x, location) => (typeof location === 'string' && location ? { ...x, location } : x);

const isScore = n => Number.isInteger(n) && n >= 0 && n <= 99;
export const parseScore = s => (/^\d{1,2}$/.test(String(s).trim()) ? Number(s) : null);

// What still stops a draft from being saved, or ''.
export function draftProblem(draft) {
  if (draft.teams.flat().some(id => !id)) return 'Pick two players for each team.';
  if (draft.end === null) return 'Stop the game first.';
  const [a, b] = draft.score.map(parseScore);
  if (a === null || b === null) return 'Enter both scores.';
  if (a === b) return 'Scores are tied. One team has to win.';
  return '';
}

export const draftToGame = d =>
  withLocation({ id: d.id, start: d.start, end: d.end, teams: d.teams.map(t => [...t]), score: d.score.map(parseScore) }, d.location);

export const gameToDraft = g => ({ ...g, teams: g.teams.map(t => [...t]), score: g.score.map(String) });

export const winnerOf = game => (game.score[0] > game.score[1] ? 0 : 1);

const mean = list => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);

export function summary(games) {
  return {
    games: games.length,
    avgLength: mean(games.map(g => g.end - g.start)),
    avgWinning: mean(games.map(g => Math.max(...g.score))),
    avgLosing: mean(games.map(g => Math.min(...g.score))),
  };
}

// One record per key from keysOf(team). Best win rate first, then most wins.
function tally(games, keysOf) {
  const rows = new Map();
  for (const game of games) {
    const winner = winnerOf(game);
    game.teams.forEach((team, side) => {
      for (const ids of keysOf(team)) {
        const key = ids.join('+');
        const row = rows.get(key) ?? { ids, wins: 0, losses: 0, diff: 0 };
        row[side === winner ? 'wins' : 'losses']++;
        row.diff += game.score[side] - game.score[1 - side];
        rows.set(key, row);
      }
    });
  }
  return [...rows.values()]
    .map(r => ({ ...r, games: r.wins + r.losses, pct: r.wins / (r.wins + r.losses) }))
    .sort((a, b) => b.pct - a.pct || b.wins - a.wins || a.losses - b.losses || b.diff - a.diff);
}

export const playerRecords = games => tally(games, team => team.map(id => [id]));
// Sorted ids, so Ann + Bo and Bo + Ann are the same team.
export const teamRecords = games => tally(games, team => [[...team].sort()]);

// Check data from storage or a backup file. Throws rather than guess.
export function normalize(raw) {
  const bad = what => { throw new Error(`Not a valid pickleball backup (${what}).`); };
  if (!raw || raw.version !== VERSION || !Array.isArray(raw.players) || !Array.isArray(raw.games)) bad('format');
  const ids = new Set();
  const players = raw.players.map(p => {
    if (!p || typeof p.id !== 'string' || !p.id || typeof p.name !== 'string' || !p.name.trim() || ids.has(p.id)) bad('players');
    ids.add(p.id);
    return { id: p.id, name: p.name.trim() };
  });
  const gameIds = new Set();
  const games = raw.games.map(g => {
    const okTeams = Array.isArray(g?.teams) && g.teams.length === 2
      && g.teams.every(t => Array.isArray(t) && t.length === 2 && t.every(id => ids.has(id)))
      && new Set(g.teams.flat()).size === 4;
    const okScore = Array.isArray(g?.score) && g.score.length === 2 && g.score.every(isScore) && g.score[0] !== g.score[1];
    const okTime = Number.isFinite(g?.start) && Number.isFinite(g?.end) && g.end >= g.start;
    if (!okTeams || !okScore || !okTime || typeof g.id !== 'string' || gameIds.has(g.id)) bad('games');
    gameIds.add(g.id);
    return withLocation({ id: g.id, start: g.start, end: g.end, teams: g.teams.map(t => [...t]), score: [...g.score] }, g.location);
  });
  let live = null;
  const l = raw.live;
  if (l && typeof l.id === 'string' && Number.isFinite(l.start) && (l.end === null || Number.isFinite(l.end))
    && Array.isArray(l.teams) && l.teams.length === 2 && l.teams.every(t => Array.isArray(t) && t.length === 2)
    && Array.isArray(l.score) && l.score.length === 2) {
    live = {
      id: l.id, start: l.start, end: l.end,
      teams: l.teams.map(t => t.map(id => (ids.has(id) ? id : null))),
      score: l.score.map(String),
    };
  }
  const session = live && readSession(raw.session ?? { start: live.start, teams: live.teams }) || readSession(raw.session);
  return { version: VERSION, players, games, session, live: session ? live : null };
}

function readSession(s) {
  if (!s || !Number.isFinite(s.start) || !Array.isArray(s.teams) || s.teams.length !== 2) return null;
  if (!s.teams.every(t => Array.isArray(t) && t.length === 2 && t.every(Boolean))) return null;
  return withLocation({ start: s.start, teams: s.teams.map(t => [...t]) }, s.location);
}

// Add a backup's players and games to `data`. Nothing already here is changed
// or removed. Players match by id, then by name, so logs kept separately on
// two phones can be combined.
export function merge(data, incoming) {
  const players = data.players.map(p => ({ ...p }));
  const idMap = new Map();
  const claimed = new Set();
  for (const p of incoming.players) {
    if (players.some(q => q.id === p.id)) { idMap.set(p.id, p.id); claimed.add(p.id); }
  }
  for (const p of incoming.players) {
    if (idMap.has(p.id)) continue;
    const match = players.find(q => !claimed.has(q.id) && nameKey(q.name) === nameKey(p.name));
    if (match) { idMap.set(p.id, match.id); claimed.add(match.id); continue; }
    let name = p.name;
    for (let n = 2; nameProblem(players, name); n++) name = `${p.name} (${n})`;
    players.push({ id: p.id, name });
    idMap.set(p.id, p.id);
    claimed.add(p.id);
  }
  const have = new Set(data.games.map(g => g.id));
  const added = incoming.games
    .filter(g => !have.has(g.id))
    .map(g => ({ ...g, teams: g.teams.map(t => t.map(id => idMap.get(id))) }));
  const games = [...data.games, ...added].sort((a, b) => a.start - b.start);
  return { data: { ...data, players, games }, added: added.length };
}

export function formatClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const pad = n => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

// --- shared storage format ---------------------------------------------------
// { players: {id: doc}, games: {id: doc}, live: {current?: doc} }. Firestore
// can't hold lists inside lists, so each team is its own field.
export function toDocs(data) {
  const byId = (list, doc) => Object.fromEntries(list.map(x => [x.id, doc(x)]));
  const gameDoc = g => ({ start: g.start, end: g.end, team1: [...g.teams[0]], team2: [...g.teams[1]], score: [...g.score] });
  return {
    players: byId(data.players, p => ({ name: p.name })),
    games: byId(data.games, g => withLocation(gameDoc(g), g.location)),
    live: data.session ? { current: withLocation({
      sessionStart: data.session.start,
      team1: [...data.session.teams[0]], team2: [...data.session.teams[1]],
      ...(data.live && { id: data.live.id, ...gameDoc(data.live) }),
    }, data.session.location) } : {},
  };
}

export function fromDocs(docs) {
  const players = Object.entries(docs.players).map(([id, p]) => ({ id, name: p.name }));
  const game = (id, g) => ({ id, start: g.start, end: g.end, teams: [[...g.team1], [...g.team2]], score: [...g.score] });
  const games = Object.entries(docs.games).map(([id, g]) => withLocation(game(id, g), g.location)).sort((a, b) => a.start - b.start);
  const current = docs.live.current;
  // A phone that was offline can send back a live game someone else already saved.
  const session = current ? readSession({ start: current.sessionStart ?? current.start, teams: [current.team1, current.team2], location: current.location }) : null;
  const live = session && current.id && !docs.games[current.id] ? game(current.id, current) : null;
  return { version: VERSION, players, games, session, live };
}

const sameDoc = (a, b) => {
  const flat = d => JSON.stringify(Object.keys(d).sort().map(k => [k, d[k]]));
  return !!a && !!b && flat(a) === flat(b);
};

// Writes that turn `from` into `to`. No value means delete.
export function changes(from, to) {
  const list = [];
  for (const name of ['players', 'games', 'live']) {
    for (const [id, value] of Object.entries(to[name])) {
      if (!sameDoc(from[name][id], value)) list.push({ name, id, value });
    }
    for (const id of Object.keys(from[name])) if (!to[name][id]) list.push({ name, id });
  }
  return list;
}

// --- sessions ----------------------------------------------------------------
// Four players split into two teams only three ways.
export const pairings = ([a, b, c, d]) => [[[a, b], [c, d]], [[a, c], [b, d]], [[a, d], [b, c]]];

const pairingKey = teams => teams.map(t => [...t].sort().join('+')).sort().join(' ');

// Games played with each split in a calendar year.
export function pairingCounts(games, ids, year) {
  const count = new Map();
  for (const g of games) {
    if (new Date(g.start).getFullYear() !== year) continue;
    const key = pairingKey(g.teams);
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  return pairings(ids).map(teams => ({ teams, games: count.get(pairingKey(teams)) ?? 0 }));
}

// Random among the splits with the fewest games this year, never the one
// played last. Partners even out, and teams change every session.
export function drawTeams(games, ids, now, random = Math.random) {
  const last = games.length ? pairingKey(games.at(-1).teams) : '';
  const options = pairingCounts(games, ids, new Date(now).getFullYear()).filter(p => pairingKey(p.teams) !== last);
  const fewest = Math.min(...options.map(p => p.games));
  const pool = options.filter(p => p.games === fewest);
  return pool[Math.floor(random() * pool.length)].teams;
}

export const sessionGames = (games, session) => games.filter(g => g.start >= session.start);

// Nobody has to remember to end a session: six quiet hours ends it.
const QUIET = 6 * 3600000;
export function sessionIsOver(data, now) {
  if (!data.session) return true;
  if (data.live) return false;
  const last = Math.max(data.session.start, ...sessionGames(data.games, data.session).map(g => g.end));
  return now - last > QUIET;
}

// Fix the player list to the roster. Players added by hand before it existed
// become the roster player of the same name; others stay only if they have games.
export function applyRoster(data, roster) {
  const idMap = new Map();
  for (const p of data.players) {
    const match = roster.find(q => q.id === p.id) ?? roster.find(q => nameKey(q.name) === nameKey(p.name));
    if (match) idMap.set(p.id, match.id);
  }
  const mapTeams = x => x && ({ ...x, teams: x.teams.map(t => t.map(id => idMap.get(id) ?? id)) });
  const games = data.games.map(mapTeams);
  const used = new Set(games.flatMap(g => g.teams.flat()));
  const others = data.players.filter(p => !idMap.has(p.id) && used.has(p.id));
  return { ...data, players: [...roster.map(p => ({ ...p })), ...others], games, session: mapTeams(data.session), live: mapTeams(data.live) };
}

// --- ratings -----------------------------------------------------------------
// Elo for doubles, replayed from every game so edits and deletions carry
// through. A team is rated at its average, and partners gain or lose the same.
export const START_RATING = 1500;
const STEP = 32;          // most a five-point win can move a rating
const USUAL_MARGIN = 5;   // bigger wins move ratings more, closer ones less

export function ratings(games, players) {
  const rows = new Map(players.map(p => [p.id, { id: p.id, rating: START_RATING, change: null }]));
  const inOrder = [...games].sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : 1));
  for (const game of inOrder) {
    const winners = game.teams[winnerOf(game)].map(id => rows.get(id));
    const losers = game.teams[1 - winnerOf(game)].map(id => rows.get(id));
    if ([...winners, ...losers].some(r => !r)) continue;   // unknown player
    const gap = (losers[0].rating + losers[1].rating - winners[0].rating - winners[1].rating) / 2;
    const expected = 1 / (1 + 10 ** (gap / 400));
    const margin = Math.abs(game.score[0] - game.score[1]);
    const move = STEP * Math.sqrt(margin / USUAL_MARGIN) * (1 - expected);
    for (const r of winners) { r.rating += move; r.change = move; }
    for (const r of losers) { r.rating -= move; r.change = -move; }
  }
  // Rank on the rounded number people see, so equal ratings share a place.
  const list = [...rows.values()]
    .map(r => ({ ...r, rating: Math.round(r.rating), change: r.change === null ? null : Math.round(r.change) }))
    .sort((a, b) => b.rating - a.rating);
  return list.map(r => ({ ...r, rank: 1 + list.filter(q => q.rating > r.rating).length }));
}
