// Login, access rules, sessions, live sync and offline entry. See README.
const { chromium, devices } = require('playwright');
const assert = require('assert');

const config = "export const firebaseConfig={apiKey:'demo',projectId:'demo-pb',authDomain:'x',emulator:true};";
const SHOTS = process.env.SHOTS;
const errors = [];

(async () => {
  for (const email of ['player1@example.com', 'player2@example.com', 'stranger@example.com']) {
    const r = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'secret12' }),
    });
    assert(r.ok, `could not create ${email}`);
  }
  const browser = await chromium.launch();
  const phone = async (name, seed) => {
    const context = await browser.newContext({ ...devices['iPhone SE'], serviceWorkers: 'block' });
    await context.route('**/js/firebase-config.js', r => r.fulfill({ contentType: 'text/javascript', body: config }));
    if (seed) await context.addInitScript(d => { if (!sessionStorage.s) { localStorage['pickleball-scorekeeper:data'] = d; sessionStorage.s = 1; } }, seed);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', e => errors.push(`${name}: ${e.message}`));
    page.on('dialog', d => d.accept());
    await page.goto('http://localhost:8123/');
    const b = text => page.getByRole('button', { name: text, exact: true });
    return {
      page, context, b,
      score: i => page.locator('.scores input').nth(i),
      teams: () => page.locator('.court .name').allTextContents(),
      games: n => page.waitForFunction(k => document.querySelectorAll('.game').length === k, n, { timeout: 30000 }),
      shot: n => (SHOTS ? page.screenshot({ path: `${SHOTS}/s${n}.png`, fullPage: true }) : null),
      login: async (email, password = 'secret12') => {
        await page.getByLabel('Email').fill(email);
        await page.getByLabel('Password').fill(password);
        await b('Sign in').click();
      },
    };
  };

  // A phone with a game logged before sharing, using a hand-added "rob".
  const seed = JSON.stringify({
    version: 1,
    players: [{ id: 'old', name: 'rob' }, { id: 'p2', name: 'Pete' }, { id: 'p3', name: 'Kevin' }, { id: 'p4', name: 'Matt' }],
    games: [{ id: 'old1', start: 1000, end: 601000, teams: [['old', 'p2'], ['p3', 'p4']], score: [11, 3] }], live: null,
  });
  const [a, z, x] = await Promise.all([phone('a', seed), phone('z'), phone('x')]);
  await a.login('player1@example.com', 'wrong123');
  await a.page.getByText('Wrong email or password.').waitFor();
  await Promise.all([a.login('player1@example.com'), z.login('player2@example.com'), x.login('stranger@example.com')]);
  await x.page.getByText('No access').waitFor();

  // One phone starts the session; the other sees the same teams and clock.
  const place = p => p.page.getByLabel('Location').locator('option:checked').textContent();
  assert.equal(await place(a), 'South Bay Tennis Center');
  await a.page.getByLabel('Location').selectOption('LA Fenix');
  await a.shot(0);
  await a.b('Start session').click();
  await z.b('Start next game').waitFor();
  assert.equal(await a.page.locator('#clock').count(), 0);   // no game running yet
  await a.shot(8);
  await a.b('Start next game').click();
  await z.page.locator('#clock').waitFor();
  assert.equal(await place(z), 'LA Fenix');
  const first = await a.teams();
  assert.equal(new Set(first).size, 4);
  assert.deepEqual(await z.teams(), first);
  await a.shot(1);

  // Both can finish it; typing survives the other phone's changes.
  await a.b('Stop game').click();
  await z.score(0).fill('11');
  await a.page.waitForFunction(() => document.querySelector('.scores input').value === '11');
  await a.score(1).pressSequentially('8');
  assert.equal(await a.score(1).inputValue(), '8');
  await a.shot(2);
  await a.b('Save game').click();
  await z.b('Start next game').waitFor();
  assert.deepEqual(await z.teams(), first);
  await z.shot(3);

  // Offline: next game on the same teams, saved and sent later.
  await z.context.setOffline(true);
  await z.b('Start next game').click();
  assert.deepEqual(await z.teams(), first);
  await z.b('Stop game').click();
  await z.score(0).fill('5');
  await z.score(1).fill('11');
  await z.b('Save game').click();
  await a.b('Games').click();
  await a.games(1);
  await z.context.setOffline(false);
  await a.games(2);

  assert.deepEqual(await a.page.locator('.where').allTextContents(), ['LA Fenix', 'LA Fenix']);

  // Ending the session on one phone ends it on both; the next draw differs.
  await z.b('End session').click();
  await a.b('Play').click();
  await a.b('Start session').waitFor();
  await a.page.getByText('Last session').waitFor();
  assert.match(await a.page.locator('.session').innerText(), /1 win[\s\S]*1 win[\s\S]*LA Fenix, 2 games/);
  await a.shot(9);
  assert.equal(await place(a), 'LA Fenix');   // last place played
  await a.b('Start session').click();
  const pairs = t => [[t[0], t[1]], [t[2], t[3]]].map(p => p.sort().join('+')).sort().join(' ');
  assert.notEqual(pairs(await a.teams()), pairs(first));

  // Scramble: offered after a game, redraws on both phones, same session.
  const playGame = async () => {
    await a.b('Start next game').click();
    await a.b('Stop game').click();
    await a.score(0).fill('11');
    await a.score(1).fill('4');
    await a.b('Save game').click();
    await a.b('Start next game').waitFor();
  };
  assert.equal(await a.b('Scramble teams').count(), 0);
  await playGame();
  const second = await a.teams();
  const headings = p => p.page.locator('.rail h2').allTextContents();
  assert.deepEqual(await headings(a), ['Session standings', `${new Date().getFullYear()} standings`, 'Games this session']);
  await a.page.getByText('since this session began').waitFor();
  await a.shot(10);
  await a.b('Scramble teams').click();
  const third = await a.teams();
  assert.notEqual(pairs(third), pairs(second));
  assert.equal(await a.b('Scramble teams').count(), 0);
  await z.b('Play').click();
  await z.page.waitForFunction(n => [...document.querySelectorAll('.court .name')].map(e => e.textContent).join() === n, third.join());
  await playGame();
  await z.page.waitForFunction(n => document.querySelector('.rail').innerText === n, await a.page.locator('.rail').innerText());   // live on both phones
  await a.b('End session').click();
  await a.page.getByText('over the last session').waitFor();
  await a.page.getByText('teams scrambled').waitFor();
  assert.match(await a.page.locator('.session').innerText(), /2 games in .*teams scrambled/);
  await a.shot(11);

  // Games from before sharing join the list under the roster names.
  await a.b('Games').click();
  await a.b('Add them to the shared games').click();
  await Promise.all([a.games(5), z.b('Games').click().then(() => z.games(5))]);
  await a.shot(4);
  await a.b('Stats').click();
  assert.equal(await a.page.locator('table').first().locator('tbody tr').count(), 4);
  const ranking = p => p.page.locator('table').first().innerText();
  const ranked = await ranking(a);
  assert.match(ranked, /1\. /);
  assert.match(ranked, /Rally/);
  await z.b('Stats').click();
  assert.equal(await ranking(z), ranked);
  const count = () => a.page.locator('.tile dd').first().textContent();
  assert.equal(await count(), '4');   // the 1970 game is not this year's
  await a.page.getByLabel('Year').selectOption('All years');
  assert.equal(await count(), '5');
  await a.page.getByLabel('Year').selectOption('1970');
  assert.equal(await count(), '1');
  await a.page.getByLabel('Year').selectOption('All years');
  await a.page.getByLabel('Location').selectOption('Palm Springs');
  await a.page.getByText('No games here yet.').waitFor();
  await a.page.getByLabel('Location').selectOption('LA Fenix');
  assert.equal(await count(), '4');   // the older game has no location
  await a.page.getByLabel('Location').selectOption('South Bay Tennis Center');
  await a.shot(7);
  await a.page.getByLabel('Location').selectOption('LA Fenix');
  assert.equal(await ranking(a), ranked);
  await a.shot(5);

  // Correct the teams of a saved game.
  await a.b('Games').click();
  await a.b('Edit').first().click();
  await a.page.getByLabel('Location').selectOption('Palm Springs');
  await a.shot(6);
  const before = await a.page.locator('.slot').allTextContents();
  await a.b(`Remove ${before[1]} from team 1`).click();
  await a.b(`Remove ${before[2]} from team 2`).click();
  assert(await a.b('Save changes').isDisabled());
  await a.b(before[2]).click();
  await a.b(before[1]).click();
  await a.b('Save changes').click();
  await z.b('Games').click();
  await z.page.getByText('Palm Springs', { exact: true }).waitFor();
  await a.b('Sign out').click();
  await a.b('Sign in').waitFor();
  assert.deepEqual(errors, []);
  console.log('shared e2e ok');
  await browser.close();
})().catch(e => { console.error(e, errors); process.exit(1); });
