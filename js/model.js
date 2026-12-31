// Data model and stats. Pure functions: no DOM, no storage.
//
// data = { version, players: [{id, name}], games: [game], session, live: draft | null }
// session = { id?, start, teams, location? } | null: teams are for the next or current game, which is live
// game = { id, start, end, teams: [[playerId, playerId], [..]], score: [n, n], location?, session? }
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

// Older games lack a location or session id. Leave the key out: Firestore
// refuses undefined.
const withText = (x, extra) => ({ ...x, ...Object.fromEntries(Object.entries(extra).filter(([, v]) => typeof v === 'string' && v)) });
const gameExtras = g => ({ location: g.location, session: g.session });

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
  withText({ id: d.id, start: d.start, end: d.end, teams: d.teams.map(t => [...t]), score: d.score.map(parseScore) }, gameExtras(d));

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
    return withText({ id: g.id, start: g.start, end: g.end, teams: g.teams.map(t => [...t]), score: [...g.score] }, gameExtras(g));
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
  return withText({ start: s.start, teams: s.teams.map(t => [...t]) }, { id: s.id, location: s.location });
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

// 95 min -> '1 h 35 min'
export function formatDuration(ms) {
  const total = Math.round(ms / 60000);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return [h && `${h} h`, (m || !h) && `${m} min`].filter(Boolean).join(' ');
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
    games: byId(data.games, g => withText(gameDoc(g), gameExtras(g))),
    live: data.session ? { current: withText({
      sessionStart: data.session.start,
      team1: [...data.session.teams[0]], team2: [...data.session.teams[1]],
      ...(data.live && { id: data.live.id, ...gameDoc(data.live) }),
    }, { location: data.session.location, sessionId: data.session.id }) } : {},
  };
}

export function fromDocs(docs) {
  const players = Object.entries(docs.players).map(([id, p]) => ({ id, name: p.name }));
  const game = (id, g) => ({ id, start: g.start, end: g.end, teams: [[...g.team1], [...g.team2]], score: [...g.score] });
  const games = Object.entries(docs.games).map(([id, g]) => withText(game(id, g), gameExtras(g))).sort((a, b) => a.start - b.start);
  const current = docs.live.current;
  // A phone that was offline can send back a live game someone else already saved.
  const session = current ? readSession({ start: current.sessionStart ?? current.start, teams: [current.team1, current.team2], location: current.location, id: current.sessionId }) : null;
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
    if (yearOf(g) !== year) continue;
    const key = pairingKey(g.teams);
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  return pairings(ids).map(teams => ({ teams, games: count.get(pairingKey(teams)) ?? 0 }));
}

// Random among the splits with the fewest games this year, never the one
// played last. Partners even out, and every draw changes the teams.
export function drawTeams(games, ids, now, random = Math.random) {
  const last = games.length ? pairingKey(games.at(-1).teams) : '';
  const options = pairingCounts(games, ids, new Date(now).getFullYear()).filter(p => pairingKey(p.teams) !== last);
  const fewest = Math.min(...options.map(p => p.games));
  const pool = options.filter(p => p.games === fewest);
  return pool[Math.floor(random() * pool.length)].teams;
}

// Teams can be redrawn between games once the current ones have played, so
// nobody can keep drawing until they like the result.
export function canScramble(data) {
  const last = data.session && sessionGames(data.games, data.session).at(-1);
  return !!last && !data.live && pairingKey(last.teams) === pairingKey(data.session.teams);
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

// Games carry their session's id. Older ones don't, but it shows: teams changed
// every session then, and a six-hour gap always ended one. A session runs from
// its first game's start to its last game's end.
export function groupSessions(games) {
  const list = [];
  for (const game of [...games].sort((a, b) => a.start - b.start)) {
    let s = list.at(-1);
    const same = s && (s.id || game.session ? s.id === game.session
      : pairingKey(s.teams) === pairingKey(game.teams) && game.start - s.end <= QUIET);
    if (!same) {
      s = { id: game.session, start: game.start, end: game.end, teams: game.teams, scrambled: false, games: [], wins: [0, 0], playerWins: new Map() };
      list.push(s);
    }
    s.games.push(game);
    s.end = Math.max(s.end, game.end);
    s.scrambled ||= pairingKey(s.teams) !== pairingKey(game.teams);
    const winners = game.teams[winnerOf(game)];
    if (!s.scrambled) s.wins[s.teams[0].includes(winners[0]) ? 0 : 1]++;
    for (const id of game.teams.flat()) s.playerWins.set(id, (s.playerWins.get(id) ?? 0) + (winners.includes(id) ? 1 : 0));
    if (game.location) s.location = game.location;
  }
  return list;
}

export function sessionSummary(sessions) {
  const breaks = sessions.flatMap(s => s.games.slice(1).map((g, i) => Math.max(0, g.start - s.games[i].end)));
  return {
    sessions: sessions.length,
    avgLength: mean(sessions.map(s => s.end - s.start)),
    avgGames: mean(sessions.map(s => s.games.length)),
    avgBreak: mean(breaks),
  };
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

// --- standings ---------------------------------------------------------------
export const yearOf = game => new Date(game.start).getFullYear();

// What a game is worth to a team: 50 for the win plus 50 x its share of all
// points scored. The two teams always add up to 100.
export function gameValue(game, side) {
  return (winnerOf(game) === side ? 50 : 0) + (50 * game.score[side]) / (game.score[0] + game.score[1]);
}

// A win is one point for each winner. Rally, the average game value, breaks
// ties; players level on both share a rank. `players` without games come last.
export function standings(games, players) {
  const rows = new Map(players.map(p => [p.id, { id: p.id, points: 0, losses: 0, value: 0, diff: 0 }]));
  for (const game of games) {
    game.teams.forEach((team, side) => {
      for (const id of team) {
        const row = rows.get(id);
        if (!row) continue;
        if (winnerOf(game) === side) row.points++; else row.losses++;
        row.value += gameValue(game, side);
        row.diff += game.score[side] - game.score[1 - side];
      }
    });
  }
  // Rounding only absorbs floating-point noise, so equal results compare equal.
  const list = [...rows.values()].map(({ value, diff, ...r }) => {
    const played = r.points + r.losses;
    return { ...r, games: played, rally: played ? Number((value / played).toFixed(9)) : null, margin: played ? diff / played : null };
  });
  const order = (a, b) => b.points - a.points || (b.rally ?? -1) - (a.rally ?? -1);
  list.sort(order);
  return list.map(r => ({ ...r, rank: 1 + list.filter(q => order(q, r) < 0).length }));
}

// Standings plus what the `recent` games did to them: places gained and Rally
// gained since before those games. Null for a player with no earlier games.
export function standingsWithChange(games, recent, players) {
  const skip = new Set(recent.map(g => g.id));
  const before = new Map(standings(games.filter(g => !skip.has(g.id)), players).map(r => [r.id, r]));
  return standings(games, players).map(r => {
    const old = before.get(r.id);
    return { ...r, rankChange: old.games ? old.rank - r.rank : null, rallyChange: old.games ? r.rally - old.rally : null };
  });
}
