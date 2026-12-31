import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyData, newDraft, nameProblem, draftProblem, summary, teamRecords,
  normalize, merge, formatClock, toDocs, fromDocs, changes, draftToGame, gameToDraft,
  drawTeams, pairingCounts, sessionIsOver, applyRoster, standings, standingsWithChange, groupSessions, sessionSummary, formatDuration, canScramble,
} from '../js/model.js';

const MIN = 60000;
const players = ['a', 'b', 'c', 'd'].map(id => ({ id, name: id.toUpperCase() }));
const game = (id, t1, t2, score, mins = 10, start = 0) =>
  ({ id, start, end: start + mins * MIN, teams: [[...t1], [...t2]], score });
const games = [
  game('1', 'ab', 'cd', [11, 5], 10),
  game('2', 'dc', 'ba', [12, 10], 20),   // same teams, sides and order swapped
  game('3', 'ac', 'bd', [11, 9], 15),
];

test('summary averages', () => {
  const s = summary(games);
  assert.equal(s.avgLength, 15 * MIN);
  assert.equal(s.avgWinning, 34 / 3);
  assert.equal(s.avgLosing, 8);
  assert.equal(summary([]).avgLength, null);
});

test('team records ignore partner order and side', () => {
  const by = Object.fromEntries(teamRecords(games).map(r => [r.ids.join(''), [r.wins, r.losses]]));
  assert.deepEqual(by, { ab: [1, 1], cd: [1, 1], ac: [1, 0], bd: [0, 1] });
});

test('a draft saves only when complete', () => {
  const d = newDraft(0, [[null, null], [null, null]]);
  assert.match(draftProblem(d), /two players/);
  d.teams = [['a', 'b'], ['c', 'd']];
  assert.match(draftProblem(d), /Stop/);
  d.end = MIN;
  for (const s of [['11', ''], ['11', '-1'], ['11', '4.5'], ['x', '3']]) { d.score = s; assert.match(draftProblem(d), /both scores/); }
  d.score = ['11', '11'];
  assert.match(draftProblem(d), /tied/);
  d.score = ['11', '0'];
  assert.equal(draftProblem(d), '');
});

test('player names are unique, ignoring case', () => {
  assert.match(nameProblem(players, ' a '), /already/);
  assert.equal(nameProblem(players, 'a', 'a'), '');
  assert.match(nameProblem(players, '  '), /Enter/);
});

test('normalize rejects damaged data', () => {
  const good = { ...emptyData(), players, games };
  assert.deepEqual(normalize(JSON.parse(JSON.stringify(good))), good);
  for (const bad of [null, {}, { ...good, version: 9 }, { ...good, players: players.slice(1) },
    { ...good, games: [game('x', 'ab', 'ac', [11, 2])] }, { ...good, games: [game('x', 'ab', 'cd', [5, 5])] }]) {
    assert.throws(() => normalize(bad), /valid/);
  }
});

test('merge matches players by name, is repeatable, and keeps local data', () => {
  const local = { ...emptyData(), players, games: [games[0]] };
  const other = {
    ...emptyData(),
    players: [{ id: 'z', name: 'a' }, { id: 'y', name: 'New' }, ...players.slice(2)],
    games: [game('9', 'zy', 'cd', [11, 1])],
  };
  const { data, added } = merge(local, other);
  assert.equal(added, 1);
  assert.equal(data.players.length, 5);
  assert.deepEqual(data.games.find(g => g.id === '9').teams, [['a', 'y'], ['c', 'd']]);
  assert.equal(merge(data, other).added, 0);
  assert.equal(merge(data, other).data.players.length, 5);
  assert.equal(local.players.length, 4);
});

test('merge never folds two players into one', () => {
  const local = { ...emptyData(), players };
  const other = { ...emptyData(), players: [{ id: 'a', name: 'Al' }, { id: 'q', name: 'A' }] };
  assert.deepEqual(merge(local, other).data.players.at(-1), { id: 'q', name: 'A (2)' });
});

test('clock format', () => {
  assert.equal(formatClock(65999), '1:05');
  assert.equal(formatClock(3661000), '1:01:01');
});

test('shared format round-trips and has no nested lists', () => {
  const session = { start: 5, teams: [['a', 'b'], ['c', 'd']] };
  const live = newDraft(6, session.teams);
  const data = { ...emptyData(), players, games: games.map((g, i) => ({ ...g, start: i, end: i + 1 })), session, live };
  assert.deepEqual(fromDocs(toDocs(data)), data);
  assert.deepEqual(normalize(JSON.parse(JSON.stringify(data))), data);
  const between = { ...data, live: null };
  assert.deepEqual(fromDocs(toDocs(between)), between);
  for (const d of Object.values(toDocs(data).games)) assert.ok(Object.values(d).flat().every(v => !Array.isArray(v)));
});

test('locations survive storage, sharing and editing; older games have none', () => {
  const at = { ...games[0], location: 'fenix', session: 's1' };
  const session = { id: 's2', start: 5, teams: [['a', 'b'], ['c', 'd']], location: 'sbtc' };
  const data = { ...emptyData(), players, games: [at, { ...games[1], start: 1 }], session, live: newDraft(6, session.teams) };
  assert.deepEqual(fromDocs(toDocs(data)), data);
  assert.deepEqual(normalize(JSON.parse(JSON.stringify(data))), data);
  assert.ok(!('location' in toDocs(data).games['2']));
  assert.deepEqual(draftToGame(gameToDraft(at)), at);
});

test('a live game already saved by someone else is dropped', () => {
  const data = { ...emptyData(), players, games, session: { start: 0, teams: games[0].teams }, live: { ...games[0], score: ['11', ''] } };
  const back = fromDocs(toDocs(data));
  assert.equal(back.live, null);
  assert.ok(back.session);
});

test('only differences are written', () => {
  const a = toDocs({ ...emptyData(), players, games });
  assert.deepEqual(changes(a, a), []);
  const b = toDocs({ ...emptyData(), players, games: [{ ...games[0], score: [11, 6] }, games[1]] });
  assert.deepEqual(changes(a, b).map(c => [c.name, c.id, !!c.value]), [['games', '1', true], ['games', '3', false]]);
});

const ids = ['a', 'b', 'c', 'd'];
const key = teams => teams.map(t => [...t].sort().join('')).sort().join('|');

test('a year of sessions: teams always change, partners stay even', () => {
  for (let run = 0; run < 50; run++) {
    const log = [];
    let last = '';
    for (let s = 0; s < 60; s++) {
      const now = new Date(2027, 0, 2 + s * 6, 9).getTime();
      const teams = drawTeams(log, ids, now);
      assert.notEqual(key(teams), last);
      last = key(teams);
      const n = 2 + Math.floor(Math.random() * 4);   // 2 to 5 games a session
      for (let g = 0; g < n; g++) log.push({ id: `${s}-${g}`, start: now + g * MIN, end: now + g * MIN + 1, teams, score: [11, 3] });
    }
    const counts = pairingCounts(log, ids, 2027).map(p => p.games);
    assert.ok(Math.max(...counts) - Math.min(...counts) <= 10, counts.join());
  }
});

test('the first draw is random and each year starts from zero', () => {
  const seen = new Set([0, 0.4, 0.9].map(x => key(drawTeams([], ids, Date.now(), () => x))));
  assert.equal(seen.size, 3);
  const old = [game('1', 'ab', 'cd', [11, 2], 10, new Date(2026, 11, 30).getTime())];
  assert.deepEqual(pairingCounts(old, ids, 2027).map(p => p.games), [0, 0, 0]);
  assert.deepEqual(pairingCounts(old, ids, 2026).map(p => p.games), [1, 0, 0]);
});

test('a forgotten session ends by itself, but not during a game', () => {
  const data = { ...emptyData(), session: { start: 0, teams: [['a', 'b'], ['c', 'd']] } };
  assert.equal(sessionIsOver(data, 60 * MIN), false);
  assert.equal(sessionIsOver(data, 7 * 60 * MIN), true);
  assert.equal(sessionIsOver({ ...data, live: newDraft(0, data.session.teams) }, 7 * 60 * MIN), false);
});

test('players added by hand become the roster player of the same name', () => {
  const roster = ['A', 'B', 'C', 'New'].map((name, i) => ({ id: `p${i + 1}`, name }));
  const data = applyRoster({ ...emptyData(), players: [...players, { id: 'x', name: 'Unused' }], games }, roster);
  assert.deepEqual(data.games[0].teams, [['p1', 'p2'], ['p3', 'd']]);
  assert.deepEqual(data.players.map(p => p.name), ['A', 'B', 'C', 'New', 'D']);
  assert.deepEqual(applyRoster(data, roster), data);
});

test('Rally: 11-10 is worth 76.2 to the winners and 23.8 to the losers', () => {
  const rows = standings([game('1', 'ab', 'cd', [11, 10])], players);
  assert.deepEqual(rows.map(r => [r.id, r.points, r.rally.toFixed(1), r.rank]),
    [['a', 1, '76.2', 1], ['b', 1, '76.2', 1], ['c', 0, '23.8', 3], ['d', 0, '23.8', 3]]);
  assert.equal(standings([game('1', 'ab', 'cd', [11, 0])], players)[0].rally, 100);
});

test('standings: points first, then Rally, whatever order games come in', () => {
  // a, b and c win twice and are split by Rally; d never wins.
  const list = [game('1', 'ab', 'cd', [11, 9]), game('2', 'ac', 'bd', [11, 2]), game('3', 'ad', 'bc', [11, 9])];
  list[2].score = [9, 11];   // b and c beat a and d
  const rows = standings(list, players);
  assert.deepEqual(rows.map(r => r.points), [2, 2, 2, 0]);
  assert.deepEqual(rows.map(r => r.id).slice(3), ['d']);
  assert.ok(rows[0].rally >= rows[1].rally && rows[1].rally >= rows[2].rally);
  assert.deepEqual(standings([...list].reverse(), players), rows);
  // More wins beats a better Rally.
  const s = standings([game('1', 'ab', 'cd', [11, 10]), game('2', 'ac', 'bd', [11, 10]), game('3', 'bd', 'ac', [11, 0])], players);
  const by = Object.fromEntries(s.map(r => [r.id, r]));
  assert.ok(by.a.points > by.c.points && by.a.rank < by.c.rank);
});

test('standings: nobody has played', () => {
  assert.deepEqual(standings([], players).map(r => [r.points, r.rally, r.rank]), Array(4).fill([0, null, 1]));
});

test('sessions are found from the games', () => {
  const H = 60 * MIN;
  const list = [
    game('1', 'ab', 'cd', [11, 5], 10, 0),
    game('2', 'dc', 'ab', [11, 9], 10, 15 * MIN),       // same teams, sides swapped
    game('3', 'ab', 'cd', [11, 7], 15, 30 * MIN),
    game('4', 'ac', 'bd', [11, 3], 20, 2 * H),          // new teams the same day
    game('5', 'ac', 'bd', [3, 11], 10, 30 * H),         // same teams, another day
  ];
  const found = groupSessions([...list].reverse());
  assert.deepEqual(found.map(s => s.games.map(g => g.id).join('')), ['123', '4', '5']);
  assert.deepEqual(found.map(s => s.wins), [[2, 1], [1, 0], [0, 1]]);
  assert.equal(found[0].end - found[0].start, 45 * MIN);
  const s = sessionSummary(found);
  assert.deepEqual([s.sessions, s.avgLength, s.avgGames, s.avgBreak], [3, 25 * MIN, 5 / 3, 5 * MIN]);
  assert.equal(sessionSummary(groupSessions([list[3]])).avgBreak, null);
  assert.equal(sessionSummary([]).avgLength, null);
});

test('duration format', () => {
  assert.deepEqual([0, 45, 60, 95].map(m => formatDuration(m * MIN)), ['0 min', '45 min', '1 h', '1 h 35 min']);
});

test('stored session ids decide the grouping, even with scrambled teams', () => {
  const H = 60 * MIN;
  const at = (id, t1, t2, start, session) => ({ ...game(id, t1, t2, [11, 5], 10, start), ...(session && { session }) });
  const found = groupSessions([
    at('1', 'ab', 'cd', 0),                 // before ids: worked out
    at('2', 'ab', 'cd', 20 * MIN),
    at('3', 'ab', 'cd', 1 * H, 's1'),       // same teams, but its own session
    at('4', 'ac', 'bd', 2 * H, 's1'),       // scrambled
    at('5', 'ac', 'bd', 9 * H, 's1'),       // long gap, still the same session
    at('6', 'ac', 'bd', 10 * H, 's2'),
  ]);
  assert.deepEqual(found.map(s => s.games.map(g => g.id).join('')), ['12', '345', '6']);
  assert.deepEqual(found.map(s => s.scrambled), [false, true, false]);
  assert.deepEqual(Object.fromEntries(found[1].playerWins), { a: 3, b: 1, c: 2, d: 0 });
});

test('scramble is offered once after a game, never mid-game', () => {
  const teams = [['a', 'b'], ['c', 'd']];
  const data = { ...emptyData(), games: [], session: { id: 's', start: 0, teams } };
  assert.equal(canScramble(data), false);                                    // nothing played yet
  data.games = [game('1', 'ab', 'cd', [11, 5], 10, 5)];
  assert.equal(canScramble(data), true);
  assert.equal(canScramble({ ...data, live: newDraft(9, teams) }), false);
  const drawn = drawTeams(data.games, ids, MIN);
  assert.notEqual(key(drawn), key(teams));
  assert.equal(canScramble({ ...data, session: { ...data.session, teams: drawn } }), false);
});

test('standings show what a session changed', () => {
  const before = [game('1', 'ab', 'cd', [11, 1]), game('2', 'ab', 'cd', [11, 10])];
  const recent = [3, 4, 5].map(i => game(String(i), 'cd', 'ab', [11, 0]));
  const by = Object.fromEntries(standingsWithChange([...before, ...recent], recent, players).map(r => [r.id, r]));
  assert.deepEqual([by.c.rank, by.c.rankChange, by.a.rank, by.a.rankChange], [1, 2, 3, -2]);
  assert.ok(by.c.rallyChange > 0 && by.a.rallyChange < 0);
  assert.ok(Math.abs(by.c.rallyChange + by.a.rallyChange) < 1e-6);   // one side's gain is the other's loss
  // First session of the year: nothing to compare with.
  assert.deepEqual(standingsWithChange(recent, recent, players).map(r => [r.rankChange, r.rallyChange]), Array(4).fill([null, null]));
  // No games yet this session: nobody has moved.
  assert.ok(standingsWithChange(before, [], players).every(r => r.rankChange === 0 && r.rallyChange === 0));
});
