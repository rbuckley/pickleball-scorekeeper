import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyData, newDraft, nameProblem, draftProblem, summary, playerRecords, teamRecords,
  normalize, merge, formatClock, toDocs, fromDocs, changes, draftToGame, gameToDraft,
  drawTeams, pairingCounts, sessionIsOver, applyRoster, ratings, START_RATING,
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

test('player records', () => {
  const by = Object.fromEntries(playerRecords(games).map(r => [r.ids[0], [r.wins, r.losses, r.diff]]));
  assert.deepEqual(by, { a: [2, 1, 6], b: [1, 2, 2], c: [2, 1, -2], d: [1, 2, -6] });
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
  const at = { ...games[0], location: 'fenix' };
  const session = { start: 5, teams: [['a', 'b'], ['c', 'd']], location: 'sbtc' };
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

const rated = list => Object.fromEntries(ratings(list, players).map(r => [r.id, r.rating]));

test('ratings: first game, margins and ties', () => {
  assert.deepEqual(rated([game('1', 'ab', 'cd', [11, 6])]), { a: 1516, b: 1516, c: 1484, d: 1484 });
  assert.ok(rated([game('1', 'ab', 'cd', [11, 0])]).a > 1516);
  assert.ok(rated([game('1', 'ab', 'cd', [11, 9])]).a < 1516);
  assert.deepEqual(ratings([], players).map(r => [r.rating, r.change, r.rank]), Array(4).fill([START_RATING, null, 1]));
  assert.deepEqual(ratings([game('1', 'ab', 'cd', [11, 6])], players).map(r => r.rank), [1, 1, 3, 3]);
});

test('ratings: an upset earns more than an expected win', () => {
  const lead = [0, 1, 2, 3].map(i => game(`l${i}`, 'ab', 'cd', [11, 6], 1, i));
  const change = last => ratings([...lead, last], players)[0].change;
  assert.ok(Math.abs(change(game('z', 'cd', 'ab', [11, 6], 1, 9))) > Math.abs(change(game('z', 'ab', 'cd', [11, 6], 1, 9))));
});

test('ratings go by when games were played, not the order they arrive', () => {
  const list = games.map((g, i) => ({ ...g, start: i }));
  assert.deepEqual(rated([...list].reverse()), rated(list));
});

test('ratings find the real order over a year of rotation', () => {
  const skill = { a: 300, b: 100, c: -100, d: -300 };
  let right = 0;
  for (let run = 0; run < 40; run++) {
    const log = [];
    for (let i = 0; i < 180; i++) {
      const teams = drawTeams(log, ids, i * 1000);
      const s = t => (skill[t[0]] + skill[t[1]]) / 2;
      const p = 1 / (1 + 10 ** ((s(teams[1]) - s(teams[0])) / 400));
      const lose = Math.floor(Math.random() * 10);
      log.push(game(String(i), teams[0], teams[1], Math.random() < p ? [11, lose] : [lose, 11], 0, i * 1000));
    }
    const order = ratings(log, players).map(r => r.id);
    if (order.indexOf('a') < order.indexOf('d')) right++;
  }
  assert.ok(right >= 36, `${right} of 40`);
});
