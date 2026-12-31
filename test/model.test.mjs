import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyData, newDraft, nameProblem, draftProblem, summary, playerRecords, teamRecords,
  normalize, merge, formatClock, toDocs, fromDocs, changes,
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
  const d = newDraft(0);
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
  const live = { ...newDraft(5), teams: [['a', null], [null, null]] };
  const data = { ...emptyData(), players, games: games.map((g, i) => ({ ...g, start: i, end: i + 1 })), live };
  assert.deepEqual(fromDocs(toDocs(data)), data);
  for (const d of Object.values(toDocs(data).games)) assert.ok(Object.values(d).flat().every(v => !Array.isArray(v)));
});

test('a live game already saved by someone else is dropped', () => {
  const data = { ...emptyData(), players, games, live: { ...games[0], score: ['11', ''] } };
  assert.equal(fromDocs(toDocs(data)).live, null);
});

test('only differences are written', () => {
  const a = toDocs({ ...emptyData(), players, games });
  assert.deepEqual(changes(a, a), []);
  const b = toDocs({ ...emptyData(), players, games: [{ ...games[0], score: [11, 6] }, games[1]] });
  assert.deepEqual(changes(a, b).map(c => [c.name, c.id, !!c.value]), [['games', '1', true], ['games', '3', false]]);
});
