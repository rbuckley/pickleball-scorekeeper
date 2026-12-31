import {
  emptyData, newId, newDraft, nameProblem, draftProblem, draftToGame, gameToDraft, winnerOf,
  toDocs, summary, playerRecords, teamRecords, normalize, merge, formatClock,
} from './model.js';
import { KEY, load, save, clearLocal } from './store.js';
import { firebaseConfig } from './firebase-config.js';

const view = document.getElementById('view');
const alertBox = document.getElementById('alert');

let data = emptyData();
let cloud = null;     // shared storage, or null when games stay on this device
let gate = null;      // 'loading' | 'login' | 'denied' while there is no data to show
let account = '';
let offline = false;
let tab = 'play';
let editing = null;   // draft copy of a saved game being corrected
let nameError = '';

// --- helpers ---------------------------------------------------------------
// Text always goes in as text nodes, so player names can't inject markup.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.flat().filter(c => c !== null && c !== false && c !== ''));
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
const byName = () => [...data.players].sort((a, b) => a.name.localeCompare(b.name));
const one = n => (n === null ? '–' : n.toFixed(1));

// --- play ------------------------------------------------------------------
function playView() {
  const live = data.live;
  if (!live) {
    const last = data.games.at(-1);
    return [
      h('h1', {}, 'Pickleball'),
      button('Start game', 'btn start', () => {
        data.live = newDraft(Date.now());
        commit(); render();
      }),
      last && h('section', {}, h('h2', {}, 'Last game'), gameCard(last)),
    ];
  }
  const update = () => { commit(); render(); };
  if (live.end === null) {
    return [
      h('h1', {}, 'Game on'),
      h('p', { className: 'clock', id: 'clock' }, formatClock(Date.now() - live.start)),
      teamPicker(live, update),
      button('Stop game', 'btn stop', () => { live.end = Math.max(live.start, Date.now()); update(); }),
      button('Discard game', 'btn quiet', discardLive),
    ];
  }
  return [
    h('h1', {}, 'Final score'),
    ...resultForm(live, update, 'Save game', () => {
      data.games.push(draftToGame(live));
      data.live = null;
      update();
    }),
    button('Resume game', 'btn quiet', () => { live.end = null; update(); }),
    button('Discard game', 'btn quiet', discardLive),
  ];
}

function discardLive() {
  if (!confirm('Discard this game? It will not be counted.')) return;
  data.live = null;
  commit(); render();
}

// Four slots; tapping a name fills the next empty one, tapping a slot clears it.
function teamPicker(draft, update) {
  const picked = draft.teams.flat();
  const full = picked.every(Boolean);
  const assign = id => {
    const team = draft.teams.find(t => t.includes(null));
    if (team) team[team.indexOf(null)] = id;
  };
  const free = byName().filter(p => !picked.includes(p.id));
  return h('section', { className: 'picker' },
    h('div', { className: 'court' }, draft.teams.map((team, t) =>
      h('div', { className: `side side-${t}` },
        h('h2', {}, `Team ${t + 1}`),
        team.map((id, i) => (id
          ? button(nameOf(id), 'slot filled', () => { team[i] = null; update(); }, { 'aria-label': `Remove ${nameOf(id)} from team ${t + 1}` })
          : h('span', { className: 'slot' }, 'Open')))))),
    full ? h('p', { className: 'hint' }, 'Tap a name to swap that player out.') : [
      free.length > 0 && h('div', { className: 'chips' },
        free.map(p => button(p.name, 'chip', () => { assign(p.id); update(); }))),
      addPlayerForm(id => { assign(id); update(); }),
    ]);
}

function addPlayerForm(onAdded) {
  const input = h('input', { type: 'text', placeholder: 'New player', 'aria-label': 'New player name', maxLength: 30, autocomplete: 'off', autocapitalize: 'words', 'data-field': 'new-player' });
  const message = h('p', { className: 'error', role: 'alert' });
  return h('form', {
    className: 'add',
    onsubmit: e => {
      e.preventDefault();
      const problem = nameProblem(data.players, input.value);
      if (problem) { message.textContent = problem; return; }
      const player = { id: newId(), name: input.value.trim() };
      data.players.push(player);
      onAdded(player.id);
    },
  }, h('div', { className: 'row' }, input, h('button', { type: 'submit', className: 'btn small' }, 'Add')), message);
}

// Shared by "just stopped" and "fix a saved game".
function resultForm(draft, update, saveLabel, onSave) {
  const status = h('p', { className: 'hint', role: 'status' });
  const saveBtn = button(saveLabel, 'btn start', () => { if (!draftProblem(draft)) onSave(); });
  const check = () => {
    const problem = draftProblem(draft);
    saveBtn.disabled = !!problem;
    status.textContent = problem;
  };
  const changed = () => { if (draft === data.live) commit(); check(); };
  const scores = h('div', { className: 'scores' }, draft.teams.map((team, t) =>
    h('label', { className: `side side-${t}` },
      h('span', {}, team.every(Boolean) ? teamName(team) : `Team ${t + 1}`),
      h('input', {
        type: 'text', inputMode: 'numeric', maxLength: 2, value: draft.score[t], autocomplete: 'off', 'data-field': `score-${t}`,
        oninput: e => { draft.score[t] = e.target.value; changed(); },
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
    teamPicker(draft, update),
    status, saveBtn,
  ];
}

// --- stats -----------------------------------------------------------------
function statsView() {
  if (!data.games.length) return [h('h1', {}, 'Stats'), h('p', { className: 'hint' }, 'Finish a game to see stats.')];
  const s = summary(data.games);
  const tile = (label, value) => h('div', { className: 'tile' }, h('dt', {}, label), h('dd', {}, value));
  return [
    h('h1', {}, 'Stats'),
    h('dl', { className: 'tiles' },
      tile('Games played', String(s.games)),
      tile('Average length', formatClock(s.avgLength)),
      tile('Average winning score', one(s.avgWinning)),
      tile('Average losing score', one(s.avgLosing))),
    recordTable('Players', 'Player', playerRecords(data.games)),
    recordTable('Teams', 'Team', teamRecords(data.games)),
  ];
}

function recordTable(title, first, rows) {
  const signed = n => (n > 0 ? `+${n.toFixed(1)}` : n.toFixed(1).replace('-', '−'));
  return h('section', {}, h('h2', {}, title), h('table', {},
    h('thead', {}, h('tr', {}, [first, 'W–L', 'Win %', 'Avg margin'].map(t => h('th', { scope: 'col' }, t)))),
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
    h('p', { className: 'meta' }, h('span', {}, `${when}, ${formatClock(game.end - game.start)}`), actions ?? null));
}

function historyView() {
  if (editing) {
    return [
      h('h1', {}, 'Edit game'),
      ...resultForm(editing, render, 'Save changes', () => {
        data.games = data.games.map(g => (g.id === editing.id ? draftToGame(editing) : g));
        editing = null;
        commit(); render();
      }),
      button('Cancel', 'btn quiet', () => { editing = null; render(); }),
      button('Delete game', 'btn quiet danger', () => {
        if (!confirm('Delete this game? This cannot be undone.')) return;
        data.games = data.games.filter(g => g.id !== editing.id);
        editing = null;
        commit(); render();
      }),
    ];
  }
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: restore });
  return [
    h('h1', {}, 'Games'),
    data.games.length ? null : h('p', { className: 'hint' }, 'No games yet.'),
    cloud && localGames().length > 0 && h('section', { className: 'notice' },
      h('p', {}, `This phone has ${localGames().length} ${localGames().length === 1 ? 'game' : 'games'} saved from before sharing.`),
      button('Add them to the shared games', 'btn small', shareLocal)),
    [...data.games].reverse().map(g =>
      gameCard(g, button('Edit', 'link', () => { editing = gameToDraft(g); render(); }))),
    h('section', {},
      h('h2', {}, 'Backup'),
      h('p', { className: 'hint' }, `Games are ${cloud ? 'shared by everyone with a login' : 'stored only on this device'}. Restoring adds any missing games and keeps what is here.`),
      h('div', { className: 'row' },
        button('Save backup', 'btn small', backup),
        button('Restore backup', 'btn small', () => file.click())),
      file),
  ];
}

const localGames = () => load().data.games;
function shareLocal() {
  const result = merge(data, load().data);
  data = result.data;
  commit();
  clearLocal();   // Firestore holds them on this device until they are sent
  showAlert(`Added ${result.added} ${result.added === 1 ? 'game' : 'games'}.`);
  render();
}

function backup() {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ ...data, live: null }, null, 2)], { type: 'application/json' }));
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
    const result = merge(data, normalize(raw));
    data = result.data;
    showAlert(`Restored ${result.added} ${result.added === 1 ? 'game' : 'games'}.`);
    commit();
  } catch (err) {
    showAlert(err.message);
  }
  render();
}

// --- players ---------------------------------------------------------------
function playersView() {
  const used = new Set([...data.games, ...(data.live ? [data.live] : [])].flatMap(g => g.teams.flat()));
  return [
    h('h1', {}, 'Players'),
    h('p', { className: 'error', role: 'alert' }, nameError),
    h('ul', { className: 'players' }, byName().map(p => h('li', {},
      h('span', {}, p.name),
      button('Rename', 'link', () => {
        const name = prompt('Player name', p.name);
        if (name === null) return;
        nameError = nameProblem(data.players, name, p.id);
        if (!nameError) { p.name = name.trim().slice(0, 30); commit(); }
        render();
      }, { 'aria-label': `Rename ${p.name}` }),
      // Someone with games stays, or those games would lose a player.
      !used.has(p.id) && button('Remove', 'link', () => {
        data.players = data.players.filter(q => q.id !== p.id);
        commit(); render();
      }, { 'aria-label': `Remove ${p.name}` })))),
    addPlayerForm(() => { nameError = ''; commit(); render(); }),
    cloud && h('section', {},
      h('h2', {}, 'Account'),
      h('p', { className: 'hint' }, `Signed in as ${account}`),
      button('Sign out', 'btn quiet', () => cloud.signOut())),
  ];
}

// --- login -----------------------------------------------------------------
function gateView() {
  if (gate === 'loading') return [h('h1', {}, 'Pickleball'), h('p', { className: 'hint', role: 'status' }, 'Loading games…')];
  if (gate === 'denied') {
    return [
      h('h1', {}, 'No access'),
      h('p', {}, `${account} is not on the list of players for this scorekeeper. Ask whoever set it up to add this address.`),
      button('Sign out', 'btn quiet', () => cloud.signOut()),
    ];
  }
  const email = h('input', { type: 'email', name: 'email', autocomplete: 'username', required: true });
  const password = h('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true });
  const message = h('p', { className: 'error', role: 'alert' });
  const submit = h('button', { type: 'submit', className: 'btn start' }, 'Sign in');
  return [
    h('h1', {}, 'Pickleball'),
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
  ];
}

function authMessage(err) {
  if (err.code === 'auth/network-request-failed') return 'No connection. Signing in needs one.';
  if (err.code === 'auth/too-many-requests') return 'Too many tries. Wait a few minutes and try again.';
  if (/^auth\/(invalid-|wrong-password|user-not-found)/.test(err.code)) return 'Wrong email or password.';
  return `Could not sign in (${err.code ?? err.message}).`;
}

// --- shell -----------------------------------------------------------------
const views = { play: playView, stats: statsView, history: historyView, players: playersView };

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
    nameError = '';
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
  data = next;
  if (editing && !data.games.some(g => g.id === editing.id)) editing = null;
  const active = document.activeElement;
  const typing = view.contains(active) && active.dataset.field ? active : null;
  render();
  const field = typing && view.querySelector(`[data-field="${typing.dataset.field}"]`);
  if (!field) return;
  if (!field.dataset.field.startsWith('score')) field.value = typing.value;
  field.focus();
}

function openLocal() {
  const first = load();
  data = first.data;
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
    if (before === null && JSON.stringify(toDocs(state.data)) === JSON.stringify(toDocs(data))) {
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
