import {
  emptyData, newDraft, newId, canScramble, draftProblem, drawTeams, pairingCounts, sessionGames, sessionIsOver, applyRoster, standings, standingsWithChange, yearOf, draftToGame, gameToDraft, winnerOf,
  toDocs, summary, teamRecords, normalize, merge, formatClock, formatDuration, groupSessions, sessionSummary,
} from './model.js';
import { KEY, load, save, clearLocal } from './store.js';
import { roster } from './roster.js';
import { locations } from './locations.js';
import { firebaseConfig } from './firebase-config.js';

const view = document.getElementById('view');
const alertBox = document.getElementById('alert');

let data = emptyData();
let cloud = null;     // shared storage, or null when games stay on this device
let gate = null;      // 'loading' | 'login' | 'denied' while there is no data to show
let account = '';
let offline = false;
let tab = 'play';
let justDrew = false; // animate the names once, right after a draw
let startAt = '';     // location picked for the next session, before it starts
let statsYear = null;  // null follows the calendar, 0 is all years
let statsAt = '';     // location the stats are limited to, or '' for all
let editing = null;   // draft copy of a saved game being corrected

// --- helpers ---------------------------------------------------------------
// Text always goes in as text nodes, so player names can't inject markup.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.flat().filter(c => c != null && c !== false && c !== ''));
  return el;
}
const button = (label, className, onclick, props = {}) =>
  h('button', { type: 'button', className, onclick, ...props }, label);

function showAlert(message) {
  alertBox.textContent = message;
  alertBox.hidden = !message;
}
function commit() {
  if (cloud) {
    cloud.save(data).then(ok => { if (!ok) showAlert('That change was refused and has been undone.'); });
  } else if (!save(data)) showAlert('Could not save to this device. Back up your games from the Games tab.');
}
const nameOf = id => data.players.find(p => p.id === id)?.name ?? '?';
const teamName = ids => ids.map(nameOf).join(' & ');
const locationName = id => locations.find(l => l.id === id)?.name ?? '';
const rosterIds = roster.map(p => p.id);
const one = n => (n === null ? '–' : n.toFixed(1));

// Two columns on a wide screen, one after the other on a phone.
const columns = (lead, rail) => [h('div', { className: 'lead' }, ...lead), h('aside', { className: 'rail' }, ...rail)];

// --- play ------------------------------------------------------------------
function playView() {
  const { live, session } = data;
  const update = () => { commit(); render(); };
  const startGame = () => { data.live = newDraft(Date.now(), data.session.teams); update(); };

  const thisYear = data.games.filter(g => yearOf(g) === new Date().getFullYear());
  const yearTable = recent => thisYear.length > 0 && progressView(thisYear, recent);

  if (sessionIsOver(data, Date.now())) {
    const last = groupSessions(data.games).at(-1);
    // Wherever you last played, until someone picks another place.
    const place = startAt || data.games.findLast(g => locationName(g.location))?.location || locations[0].id;
    return columns([
      h('h1', {}, 'New session'),
      court([['?', '?'], ['?', '?']].map(t => t.map(() => h('span', { className: 'unknown', 'aria-hidden': 'true' }, '?')))),
      locationPicker(place, id => { startAt = id; }),
      button('Start session', 'btn start', () => {
        const now = Date.now();
        data.session = { id: newId(), start: now, teams: drawTeams(data.games, rosterIds, now), location: startAt || place };
        startAt = '';
        justDrew = true;
        update();
      }),
      h('p', { className: 'hint' }, 'Draws new teams. The clock starts when you start a game.'),
    ], [
      last && h('section', {}, h('h2', {}, 'Last session'), sessionCard(last)),
      yearTable(last ? last.games : []),
    ]);
  }
  const played = sessionGames(data.games, session);
  const place = () => locationPicker(session.location, id => { session.location = id; update(); });
  const rail = [
    played.length > 0 && standingsView(played, 'Session standings'),
    yearTable(played),
    played.length > 0 && h('section', {}, h('h2', {}, 'Games this session'), [...played].reverse().map(g => gameCard(g))),
  ];
  if (!live) {
    return columns([
      h('h1', {}, `Game ${played.length + 1}`),
      teamsBoard(session.teams, played),
      button('Start next game', 'btn start', startGame),
      canScramble(data) && button('Scramble teams', 'btn quiet', () => {
        session.teams = drawTeams(data.games, rosterIds, Date.now());
        justDrew = true;
        update();
      }),
      place(),
      button('End session', 'btn quiet', () => {
        data.session = null;
        update();
      }),
    ], rail);
  }
  if (live.end === null) {
    return columns([
      h('h1', {}, `Game ${played.length + 1}`),
      h('p', { className: 'clock', id: 'clock' }, formatClock(Date.now() - live.start)),
      teamsBoard(live.teams, played),
      button('Stop game', 'btn stop', () => { live.end = Math.max(live.start, Date.now()); update(); }),
      place(),
      button('Discard game', 'btn quiet', discardLive),
    ], rail);
  }
  return columns([
    h('h1', {}, 'Final score'),
    ...resultForm(live, 'Save game', () => {
      data.games.push(draftToGame({ ...live, location: session.location, session: session.id }));
      data.live = null;
      update();
    }),
    h('div', { className: 'pair' },
      button('Resume game', 'btn quiet', () => { live.end = null; update(); }),
      button('Discard game', 'btn quiet', discardLive)),
  ], rail);
}

// A court from above: two service boxes and a kitchen on each side of the net.
// `sides` is what stands in each service box; `under` goes below each half.
function court(sides, under = null) {
  return h('div', { className: justDrew ? 'court drawn' : 'court' },
    h('div', { className: 'surface' }, sides.map((boxes, t) =>
      h('div', { className: `half half-${t}` },
        h('div', { className: 'boxes' }, boxes.map(b => h('div', { className: 'box' }, b))),
        h('div', { className: 'kitchen' })))),
    under && h('div', { className: 'under' }, under));
}

function locationPicker(value, onPick) {
  const known = !!locationName(value);
  return h('label', { className: 'location' }, 'Location',
    h('select', { 'data-field': 'location', onchange: e => onPick(e.target.value) },
      !known && h('option', { value: '', selected: true, disabled: true }, 'Not set'),
      locations.map(l => h('option', { value: l.id, selected: l.id === value }, l.name))));
}

function teamsBoard(teams, played) {
  const same = (a, b) => a.every(id => b.includes(id));
  const wins = [0, 1].map(t => played.filter(g => same(g.teams[winnerOf(g)], teams[t])).length);
  const board = court(
    teams.map(team => team.map(id => h('p', { className: 'name' }, nameOf(id)))),
    played.length > 0 && wins.map(n => h('p', { className: 'wins' },
      h('span', { className: 'balls', 'aria-hidden': 'true' }, Array.from({ length: n }, () => h('i'))),
      `${n} ${n === 1 ? 'win' : 'wins'}`)));
  justDrew = false;
  return board;
}

function discardLive() {
  if (!confirm('Discard this game? It will not be counted.')) return;
  data.live = null;
  commit(); render();
}

// For correcting a saved game: tap a name to take them out, then tap who goes in.
function teamPicker(draft, update) {
  const picked = draft.teams.flat();
  const free = data.players.filter(p => !picked.includes(p.id));
  return h('section', { className: 'picker' },
    h('h2', {}, 'Teams'),
    court(draft.teams.map((team, t) =>
        team.map((id, i) => (id
          ? button(nameOf(id), 'slot filled', () => { team[i] = null; update(); }, { 'aria-label': `Remove ${nameOf(id)} from team ${t + 1}` })
          : h('span', { className: 'slot' }, 'Open'))))),
    picked.every(Boolean) ? h('p', { className: 'hint' }, 'To change teams, tap two names to take them out, then put them back in the other order.')
      : h('div', { className: 'chips' }, free.map(p => button(p.name, 'chip', () => {
        const team = draft.teams.find(t => t.includes(null));
        team[team.indexOf(null)] = p.id;
        update();
      }))));
}

// Shared by "just stopped" and "fix a saved game".
function resultForm(draft, saveLabel, onSave, picker = []) {
  const status = h('p', { className: 'hint', role: 'status' });
  const saveBtn = button(saveLabel, 'btn start', () => { if (!draftProblem(draft)) onSave(); });
  const check = () => {
    const problem = draftProblem(draft);
    saveBtn.disabled = !!problem;
    status.textContent = problem;
  };
  const changed = () => { if (draft === data.live) commit(); check(); };
  const scores = h('div', { className: 'scores' }, draft.teams.map((team, t) =>
    h('label', {},
      h('span', {}, team.every(Boolean) ? teamName(team) : `Team ${t + 1}`),
      h('input', {
        type: 'text', inputMode: 'numeric', maxLength: 2, value: draft.score[t], autocomplete: 'off', 'data-field': `score-${t}`,
        oninput: e => { draft.score[t] = e.target.value; changed(); },
        onkeydown: e => { if (e.key === 'Enter') saveBtn.click(); },
      }))));
  // For when nobody remembered to hit stop.
  const minutes = h('input', {
    type: 'number', 'data-field': 'minutes', min: 0, max: 600, step: 'any', inputMode: 'decimal',
    value: String(Math.round((draft.end - draft.start) / 6000) / 10),
    oninput: e => {
      const m = e.target.valueAsNumber;
      if (!(m >= 0 && m <= 600)) return;
      draft.end = draft.start + Math.round(m * 60000);
      changed();
    },
  });
  check();
  return [
    scores,
    h('label', { className: 'length' }, 'Game length in minutes', minutes),
    ...picker,
    status, saveBtn,
  ];
}

// --- stats -----------------------------------------------------------------
function statsView() {
  if (!data.games.length) return [h('h1', {}, 'Stats'), h('p', { className: 'hint' }, 'Finish a game to see stats.')];
  const thisYear = new Date().getFullYear();
  const year = statsYear ?? thisYear;   // 0 is all years
  const years = [...new Set([thisYear, ...data.games.map(yearOf)])].sort((a, b) => b - a);
  const games = data.games.filter(g => (!year || yearOf(g) === year) && (!statsAt || g.location === statsAt));
  const s = summary(games);
  // A session still being played would drag the averages down.
  const open = !sessionIsOver(data, Date.now());
  const p = sessionSummary(groupSessions(open ? games.filter(g => g.start < data.session.start) : games));
  const tile = (label, value) => h('div', { className: 'tile' }, h('dt', {}, label), h('dd', {}, value));
  const filter = (label, field, options, value, onPick) => h('label', { className: 'location' }, label,
    h('select', { 'data-field': field, onchange: e => { onPick(e.target.value); render(); } },
      options.map(o => h('option', { value: String(o.id), selected: o.id === value }, o.name))));
  const filters = h('div', { className: 'filters' },
      filter('Year', 'year', [...years.map(y => ({ id: y, name: String(y) })), { id: 0, name: 'All years' }], year, v => { statsYear = Number(v); }),
      filter('Location', 'location', [{ id: '', name: 'All locations' }, ...locations], statsAt, v => { statsAt = v; }));
  return [
    h('div', { className: 'heading' }, h('h1', {}, 'Stats'), filters),
    ...columns(games.length ? [
      standingsView(games),
      teamsTable(teamRecords(games)),
    ] : [h('p', { className: 'hint' }, 'No games here yet.')], [
      games.length > 0 && h('dl', { className: 'tiles' },
        tile('Games played', String(s.games)),
        tile('Average game length', formatClock(s.avgLength)),
        tile('Average winning score', one(s.avgWinning)),
        tile('Average losing score', one(s.avgLosing))),
      p.sessions > 0 && h('section', {}, h('h2', {}, 'Sessions'), h('dl', { className: 'tiles' },
        tile('Sessions played', String(p.sessions)),
        tile('Average session length', formatDuration(p.avgLength)),
        tile('Games per session', one(p.avgGames)),
        tile('Break between games', p.avgBreak === null ? '–' : formatDuration(p.avgBreak)))),
      balanceView(year || thisYear),
    ]),
  ];
}

const signed = n => (n > 0 ? `+${n.toFixed(1)}` : n.toFixed(1).replace('-', '−'));

// The roster, plus anyone else with a game in the list.
function playersIn(games) {
  const played = new Set(games.flatMap(g => g.teams.flat()));
  return data.players.filter(p => rosterIds.includes(p.id) || played.has(p.id));
}

// The year so far, with what the latest session has changed.
function progressView(games, recent) {
  const rows = standingsWithChange(games, recent, playersIn(games));
  const places = n => (n ? h('span', { className: n > 0 ? 'up' : 'down' },
    h('span', { 'aria-hidden': 'true' }, `${n > 0 ? '▲' : '▼'}${Math.abs(n)}`),
    h('span', { className: 'sr' }, `${n > 0 ? 'up' : 'down'} ${Math.abs(n)}`)) : null);
  const rally = n => {
    const shown = n === null ? 0 : Number(n.toFixed(1));
    return h('td', { className: shown > 0 ? 'up' : shown < 0 ? 'down' : '' }, n === null ? '–' : shown ? signed(shown) : '0.0');
  };
  const compared = rows.some(r => r.rallyChange !== null) && recent.length > 0;
  return h('section', {}, h('h2', {}, `${new Date().getFullYear()} standings`), h('table', {},
    h('thead', {}, h('tr', {}, ['Player', 'Pts', 'W–L', 'Rally', compared && 'Change'].filter(Boolean).map(t => h('th', { scope: 'col' }, t)))),
    h('tbody', {}, rows.map(r => h('tr', {},
      h('th', { scope: 'row' }, `${r.rank}. ${nameOf(r.id)} `, compared && places(r.rankChange)),
      h('td', {}, String(r.points)),
      h('td', {}, `${r.points}–${r.losses}`),
      h('td', {}, one(r.rally)),
      compared && rally(r.rallyChange))))),
  compared && h('p', { className: 'hint' }, `Arrows show places moved, and Change shows Rally gained or lost, ${sessionIsOver(data, Date.now()) ? 'over the last session' : 'since this session began'}.`));
}

function standingsView(games, brief = '') {
  const players = playersIn(games);
  return h('section', {}, h('h2', {}, brief || 'Standings'), h('table', {},
    h('thead', {}, h('tr', {}, ['Player', 'Pts', 'W–L', 'Rally', 'Avg margin'].map(t => h('th', { scope: 'col' }, t)))),
    h('tbody', {}, standings(games, players).map(r => h('tr', {},
      h('th', { scope: 'row' }, `${r.rank}. ${nameOf(r.id)}`),
      h('td', {}, String(r.points)),
      h('td', {}, `${r.points}–${r.losses}`),
      h('td', {}, one(r.rally)),
      h('td', {}, r.margin === null ? '–' : signed(r.margin)))))),
  !brief && h('p', { className: 'hint' }, 'A win is 1 point. Rally breaks ties: each game is worth 50 for a win plus 50 × your share of the points, averaged.'));
}

function balanceView(year) {
  return h('section', {}, h('h2', {}, `Team rotation in ${year}`),
    h('p', { className: 'hint' }, 'Counts games at every location.'), h('table', {},
    h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Teams'), h('th', { scope: 'col' }, 'Games'))),
    h('tbody', {}, pairingCounts(data.games, rosterIds, year).map(p => h('tr', {},
      h('th', { scope: 'row' }, `${teamName(p.teams[0])} vs ${teamName(p.teams[1])}`),
      h('td', {}, String(p.games)))))));
}

function teamsTable(rows) {
  return h('section', {}, h('h2', {}, 'Teams'), h('table', {},
    h('thead', {}, h('tr', {}, ['Team', 'W–L', 'Win %', 'Avg margin'].map(t => h('th', { scope: 'col' }, t)))),
    h('tbody', {}, rows.map(r => h('tr', {},
      h('th', { scope: 'row' }, teamName(r.ids)),
      h('td', {}, `${r.wins}–${r.losses}`),
      h('td', {}, `${Math.round(r.pct * 100)}%`),
      h('td', {}, signed(r.diff / r.games)))))));
}

// --- games -----------------------------------------------------------------
function gameCard(game, actions) {
  const winner = winnerOf(game);
  const when = new Date(game.start).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  return h('article', { className: 'game' },
    [winner, 1 - winner].map(t => h('p', { className: t === winner ? 'line won' : 'line' },
      h('span', {}, teamName(game.teams[t])), h('span', {}, String(game.score[t])))),
    locationName(game.location) && h('p', { className: 'where' }, locationName(game.location)),
    h('p', { className: 'meta' }, h('span', {}, `${when}, ${formatClock(game.end - game.start)}`), actions ?? null));
}

// How a session came out: wins for each team and every score in order, or wins
// for each player if the teams were scrambled.
function sessionCard(s) {
  const lead = s.wins[1] > s.wins[0] ? 1 : 0;
  const day = new Date(s.start).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  const score = g => {
    const side = g.teams[0].includes(s.teams[lead][0]) ? 0 : 1;
    return `${g.score[side]}–${g.score[1 - side]}`;
  };
  const wins = n => `${n} ${n === 1 ? 'win' : 'wins'}`;
  return h('article', { className: 'session' },
    s.scrambled
      ? [...s.playerWins].sort((a, b) => b[1] - a[1]).map(([id, n], i, all) => h('p', { className: n === all[0][1] && n > all.at(-1)[1] ? 'line won' : 'line' },
        h('span', {}, nameOf(id)), h('span', {}, wins(n))))
      : [lead, 1 - lead].map(t => h('p', { className: s.wins[t] > s.wins[1 - t] ? 'line won' : 'line' },
        h('span', {}, teamName(s.teams[t])), h('span', {}, wins(s.wins[t])))),
    !s.scrambled && h('p', { className: 'scoreline' }, s.games.map(g => h('span', {}, score(g)))),
    h('p', { className: 'recap' }, [day, locationName(s.location), `${s.games.length} ${s.games.length === 1 ? 'game' : 'games'} in ${formatDuration(s.end - s.start)}`, s.scrambled && 'teams scrambled'].filter(Boolean).join(', ')));
}

function historyView() {
  if (editing) {
    return [h('div', { className: 'lead only' },
      h('h1', {}, 'Edit game'),
      ...resultForm(editing, 'Save changes', () => {
        data.games = data.games.map(g => (g.id === editing.id ? draftToGame(editing) : g));
        editing = null;
        commit(); render();
      }, [locationPicker(editing.location, id => { editing.location = id; }), teamPicker(editing, render)]),
      button('Cancel', 'btn quiet', () => { editing = null; render(); }),
      button('Delete game', 'btn quiet danger', () => {
        if (!confirm('Delete this game? This cannot be undone.')) return;
        data.games = data.games.filter(g => g.id !== editing.id);
        editing = null;
        commit(); render();
      }),
    )];
  }
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: restore });
  return columns([
    h('h1', {}, 'Games'),
    data.games.length ? null : h('p', { className: 'hint' }, 'No games yet.'),
    cloud && localGames().length > 0 && h('section', { className: 'notice' },
      h('p', {}, `This phone has ${localGames().length} ${localGames().length === 1 ? 'game' : 'games'} saved from before sharing.`),
      button('Add them to the shared games', 'btn small', shareLocal)),
    ...groupSessions(data.games).reverse().map(s => h('section', { className: 'by-session' },
      sessionCard(s),
      h('div', { className: 'games' }, [...s.games].reverse().map(g =>
        gameCard(g, button('Edit', 'link', () => { editing = gameToDraft(g); render(); })))))),
  ], [
    h('section', {},
      h('h2', {}, 'Backup'),
      h('p', { className: 'hint' }, `Games are ${cloud ? 'shared by everyone with a login' : 'stored only on this device'}. Restoring adds any missing games and keeps what is here.`),
      h('div', { className: 'row' },
        button('Save backup', 'btn small', backup),
        button('Restore backup', 'btn small', () => file.click())),
      file),
    cloud && h('section', {},
      h('h2', {}, 'Account'),
      h('p', { className: 'hint' }, `Signed in as ${account}`),
      button('Sign out', 'btn quiet', () => cloud.signOut())),
  ]);
}

const localData = () => applyRoster(load().data, roster);
const localGames = () => load().data.games;
function shareLocal() {
  const result = merge(data, localData());
  data = result.data;
  commit();
  clearLocal();   // Firestore holds them on this device until they are sent
  showAlert(`Added ${result.added} ${result.added === 1 ? 'game' : 'games'}.`);
  render();
}

function backup() {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ ...data, session: null, live: null }, null, 2)], { type: 'application/json' }));
  const d = new Date();
  const day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-');
  h('a', { href: url, download: `pickleball-${day}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function restore(e) {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    let raw;
    try { raw = JSON.parse(text); } catch { throw new Error('That file is not a pickleball backup.'); }
    const result = merge(data, applyRoster(normalize(raw), roster));
    data = result.data;
    showAlert(`Restored ${result.added} ${result.added === 1 ? 'game' : 'games'}.`);
    commit();
  } catch (err) {
    showAlert(err.message);
  }
  render();
}

// --- login -----------------------------------------------------------------
function gateView() {
  if (gate === 'loading') return [h('p', { className: 'loading', role: 'status' }, 'Loading games…')];
  if (gate === 'denied') {
    return [h('div', { className: 'lead only' },
      h('h1', {}, 'No access'),
      h('p', {}, `${account} is not on the list of players for this scorekeeper. Ask whoever set it up to add this address.`),
      button('Sign out', 'btn quiet', () => cloud.signOut()),
    )];
  }
  const email = h('input', { type: 'email', name: 'email', autocomplete: 'username', required: true });
  const password = h('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true });
  const message = h('p', { className: 'error', role: 'alert' });
  const submit = h('button', { type: 'submit', className: 'btn start' }, 'Sign in');
  return [h('div', { className: 'lead only' },
    h('h1', {}, 'Sign in'),
    h('form', {
      className: 'login',
      onsubmit: async e => {
        e.preventDefault();
        message.textContent = '';
        submit.disabled = true;
        try { await cloud.signIn(email.value, password.value); } catch (err) { message.textContent = authMessage(err); }
        submit.disabled = false;
      },
    }, h('label', {}, 'Email', email), h('label', {}, 'Password', password), message, submit),
    button('Forgot password', 'link', async () => {
      if (!email.reportValidity()) return;
      try {
        await cloud.resetPassword(email.value);
        message.textContent = 'If that address has a login, a reset email is on its way.';
      } catch (err) { message.textContent = authMessage(err); }
    }),
  )];
}

function authMessage(err) {
  if (err.code === 'auth/network-request-failed') return 'No connection. Signing in needs one.';
  if (err.code === 'auth/too-many-requests') return 'Too many tries. Wait a few minutes and try again.';
  if (/^auth\/(invalid-|wrong-password|user-not-found)/.test(err.code)) return 'Wrong email or password.';
  return `Could not sign in (${err.code ?? err.message}).`;
}

// --- shell -----------------------------------------------------------------
const views = { play: playView, stats: statsView, history: historyView };

function render() {
  view.replaceChildren(...(gate ? gateView() : views[tab]()).flat().filter(Boolean));
  document.querySelector('.tabs').hidden = !!gate;
  document.getElementById('offline').hidden = !!gate || !offline;
  for (const b of document.querySelectorAll('[data-tab]')) {
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
}

for (const b of document.querySelectorAll('[data-tab]')) {
  b.addEventListener('click', () => {
    tab = b.dataset.tab;
    editing = null;
    render();
    scrollTo(0, 0);
  });
}

// The clock is derived from the start time, so a locked phone or a reload
// doesn't lose time.
setInterval(() => {
  const clock = document.getElementById('clock');
  if (clock && data.live) clock.textContent = formatClock(Date.now() - data.live.start);
}, 250);

// Data changed somewhere else: another phone, or another tab. Redraw without
// losing what is being typed here.
function adopt(next) {
  data = applyRoster(next, roster);
  if (editing && !data.games.some(g => g.id === editing.id)) editing = null;
  const active = document.activeElement;
  const typing = view.contains(active) && active.dataset.field ? active : null;
  render();
  const field = typing && view.querySelector(`[data-field="${typing.dataset.field}"]`);
  if (!field) return;
  if (!/^(score|location|year)/.test(field.dataset.field)) field.value = typing.value;
  field.focus();
}

function openLocal() {
  const first = load();
  data = applyRoster(first.data, roster);
  showAlert(first.error);
  render();
  addEventListener('storage', e => {
    if (e.key !== KEY) return;
    const { data: next, error } = load();
    showAlert(error);
    adopt(next);
  });
}

async function openShared() {
  gate = 'loading';
  render();
  const { openCloud } = await import('./cloud.js');
  cloud = openCloud(firebaseConfig, state => {
    const before = gate;
    gate = state.gate;
    account = state.user ?? '';
    offline = !!state.offline;
    if (gate) { data = emptyData(); editing = null; render(); return; }
    // Our own change coming back: nothing to redraw.
    if (before === null && JSON.stringify(toDocs(applyRoster(state.data, roster))) === JSON.stringify(toDocs(data))) {
      document.getElementById('offline').hidden = !offline;
      return;
    }
    adopt(state.data);
  }, showAlert);
}

if (firebaseConfig) {
  openShared().catch(() => showAlert('Could not load. Check the connection and reload.'));
} else openLocal();
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* offline support is optional */ });
}
