const {chromium,devices}=require('playwright');const assert=require('assert');
const cfg="export const firebaseConfig={apiKey:'demo',projectId:'demo-pb',authDomain:'x',emulator:true};";
(async()=>{
for(const e of ['player1@example.com','player2@example.com','stranger@example.com']){const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:e,password:'secret12'})});assert(r.ok)}
const b=await chromium.launch();const errs=[];
const phone=async(n,seed)=>{const c=await b.newContext({...devices['iPhone SE'],serviceWorkers:'block'});await c.route('**/js/firebase-config.js',r=>r.fulfill({contentType:'text/javascript',body:cfg}));if(seed)await c.addInitScript(d=>{if(!sessionStorage.s){localStorage['pickleball-scorekeeper:data']=d;sessionStorage.s=1}},seed);
const p=await c.newPage();p.setDefaultTimeout(8000);p.on('pageerror',e=>errs.push(n+e.message));p.on('dialog',d=>d.accept());await p.goto('http://localhost:8123/');p.B=x=>p.getByRole('button',{name:x,exact:true});p.c=c;
p.login=async(e,w='secret12')=>{await p.getByLabel('Email').fill(e);await p.getByLabel('Password').fill(w);await p.B('Sign in').click()};return p};
const seed=JSON.stringify({version:1,players:['p','q','r','s'].map(i=>({id:i,name:i=='p'?'rob':'Old'+i})),games:[{id:'old1',start:1000,end:601000,teams:[['p','q'],['r','s']],score:[11,3]}],live:null});
const [a,z,x]=await Promise.all([phone('a',seed),phone('z'),phone('x')]);
await a.login('player1@example.com','wrong123');await a.getByText('Wrong email or password.').waitFor();
await Promise.all([a.login('player1@example.com'),z.login('player2@example.com'),x.login('stranger@example.com')]);
await x.getByText('No access').waitFor();console.log('stranger denied');
await a.B('Start game').click();await z.locator('#clock').waitFor();console.log('live game shared');
for(const n of ['Rob','Kai','Al']){await a.getByLabel('New player name').fill(n);await a.B('Add').click()}
await z.getByRole('button',{name:'Remove Al from team 2'}).waitFor();
// z typing while a changes something
await z.getByLabel('New player name').fill('Da');await a.getByRole('button',{name:'Remove Al from team 2'}).click();await z.B('Al').waitFor();
assert.equal(await z.getByLabel('New player name').inputValue(),'Da');assert(await z.evaluate(()=>document.activeElement.dataset.field==='new-player'));
await z.B('Al').click();await z.getByLabel('New player name').fill('Dana');await z.B('Add').click();
await a.getByRole('button',{name:'Remove Dana from team 2'}).waitFor();
await a.B('Stop game').click();await z.B('Save game').waitFor();
await z.locator('.scores input').nth(0).fill('11');await a.waitForFunction(()=>document.querySelector('.scores input').value==='11');
await a.locator('.scores input').nth(1).pressSequentially('8');assert.equal(await a.locator('.scores input').nth(1).inputValue(),'8');
await a.B('Save game').click();await z.B('Start game').waitFor();await z.B('Games').click();assert.equal(await z.locator('.game').count(),1);console.log('save synced');

// local games
await a.B('Games').click();await a.B('Add them to the shared games').click();await z.waitForFunction(()=>document.querySelectorAll('.game').length===2);
await a.waitForFunction(()=>document.querySelectorAll('.game').length===2&&!document.querySelector('.notice'));
await z.B('Players').click();assert.equal(await z.getByText('rob',{exact:false}).count(),1);console.log('local games uploaded, Rob matched');
// offline entry on z
await z.c.setOffline(true);await z.B('Play').click();await z.B('Start game').click();for(const n of ['Rob','Al','Kai','Dana'])await z.B(n).click();await z.B('Stop game').click();
await z.locator('.scores input').nth(0).fill('5');await z.locator('.scores input').nth(1).fill('11');await z.B('Save game').click();await z.B('Games').click();assert.equal(await z.locator('.game').count(),3);
await a.waitForTimeout(500);assert.equal(await a.locator('.game').count(),2);
await z.c.setOffline(false);await a.waitForFunction(()=>document.querySelectorAll('.game').length===3,null,{timeout:30000});console.log('offline game synced');
await a.reload();await a.B('Stats').click();await a.getByText('Average length').waitFor();console.log((await a.locator('.tiles').innerText()).replace(/\n/g,' | '));
await a.B('Players').click();await a.B('Sign out').click();await a.B('Sign in').waitFor();
console.log('errors',errs);await b.close()})().catch(e=>{console.error(e);process.exit(1)})
