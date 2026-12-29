import {probePhone} from '../../tests/phone-fixture.cjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import snapshot from '../../storage/snapshot.js';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {importCandidate,auditCandidate} from '../dist/business/migration-audit.js';
import {openAuthority,publishCandidate} from '../dist/business/authority.js';
import {backupLibrary} from '../dist/business/library-backup.js';

const now=Date.parse('2026-06-01T20:01:00Z');
const schedule=['00','05','08','11','14','17','20','23'].map(h=>h+':00 walk '+h).join('\n');
const reply=text=>Response.json({choices:[{message:{content:text}}]});
const state=()=>({roles:[{id:'a',name:'A',prompt:'角色原文'}],user:{name:'U'},notes:[],
  settings:{language:'简体中文'},wallet:{nextSalaryMonth:25000,ledger:[{id:'opening',cents:1000}]},
  messages:[{id:'m',role:'a',author:'user',text:'原文',createdAt:now-60000}]});
async function fixture(t,initial=state()){
  const root=await mkdtemp(join(tmpdir(),'snow-daily-')),live=join(root,'live'),base=join(root,'base');
  const seed=new ProfileRepository(join(root,'seed'),join(root,'media'));
  const input=await snapshot.capture({readRaw:()=>JSON.stringify(initial),books:async()=>[]},'synthetic');
  try{await importCandidate(seed,input,()=>{});await backupLibrary(seed,base)}finally{seed.close()}
  await publishCandidate(live,base,await auditCandidate(base,input,root));
  let app;
  t.after(async()=>{await app?.close();await rm(root,{recursive:true,force:true})});
  return async(options={},respond=()=>reply(schedule),port=8765)=>{
    await app?.close();
    const authority=await openAuthority(live),repo=authority.repo;
    const repository=new ConfigRepository(':memory:'),bootstrap=randomUUID(),calls=[];
    const base='https://daily.example/';
    repository.approve(base,0);
    const id=repository.save({base,key:'synthetic-daily-key',label:'Mock',model:'mock',protocol:'openai-compatible',
      parameters:{temperature:0,topP:0}},1);
    repository.activate(id,2);
    let worker;
    const daily={modes:{schedule:'server'},zone:'UTC',verifiedHead:repo.watermark(),drained:true,
      permission:()=> 'grant-v1',now:()=>now,attach:value=>{worker=value},...options};
    app=createCore({authority,port,repository,bootstrap,daily,transport:async(_url,request)=>{
      assert.equal(repo.db.isTransaction,false);
      calls.push(JSON.parse(request.body));
      return respond(calls,repo);
    }});
    const origin='http://127.0.0.1:'+port;
    const same={host:new URL(origin).host,origin};
    const session=await app.inject({url:'/api/v1/b2/session',method:'POST',headers:{...same,authorization:'Bearer '+bootstrap}});
    const headers={...same,cookie:session.headers['set-cookie'].split(';')[0],'x-snow-csrf':session.json().csrf,
      'x-snow-phone-generation':authority.generation};
    const post=(url,payload)=>app.inject({method:'POST',url,headers,payload});
    const legacy=kind=>post('/api/v1/b2/language/character-'+kind,{turnId:randomUUID(),attemptId:randomUUID(),stream:false,
      input:{current:{text:'Write'},history:[],app:{day:'2026-06-01'}},context:{}});
    return {repo,worker,app,post,headers,legacy,calls,root,live,authority};
  };
}
test('legacy schedule request is stopped before dispatch even when no time zone is available',async t=>{
  const start=await fixture(t);
  const {legacy,calls}=await start({zone:undefined});
  const res=await legacy('schedule');
  assert.deepEqual([res.statusCode,calls.length],[409,0]);
});

const stats=repo=>['role_schedules','role_diaries','library_archive'].map(table=>repo.db.prepare('SELECT COUNT(*) n FROM '+table).get().n);
const runs=repo=>repo.db.prepare('SELECT * FROM daily_runs ORDER BY day,kind').all();
const wait=async check=>{for(let i=0;i<500;i++){if(check())return;await new Promise(r=>setTimeout(r,10))}assert.fail('Timed out waiting for daily condition')};
const sync=a=>a.post('/api/v1/business/character-daily',{zone:'UTC'});

test('schedule: last 12 eligible, no legacy duplicate, one archive, restart and independent diary',async t=>{
  const s=state();
  s.messages=Array.from({length:18},(_,i)=>({...s.messages[0],id:'m'+i,text:'历史'+i,createdAt:now-50000+i}));
  s.messages[15].revoked=true;s.messages[16].author='system';s.messages[17].createdAt=now+1;
  const start=await fixture(t,s),a=await start();
  await wait(()=>runs(a.repo)[0]?.state==='done');
  const body=a.calls[0];
  assert.equal(body.model,'mock');
  assert.deepEqual(body.messages.filter(m=>m.content.startsWith('历史')).map(m=>m.content),s.messages.slice(3,15).map(m=>m.text));
  assert.match(JSON.stringify(body),/zh-Hans/);
  assert.match(JSON.stringify(body),/角色原文/);
  assert.doesNotMatch(JSON.stringify(body),/\\"(?:localTime|lastMessageAt)\\"/);
  await Promise.all([a.worker.tick(),a.worker.tick(),sync(a),sync(a)]);
  assert.equal((await a.legacy('schedule')).statusCode,409);
  assert.equal(a.calls.length,1);
  assert.deepEqual(stats(a.repo),[1,0,1]);
  assert.equal(a.repo.life.read('a').collections.schedule[0].payload.text,schedule);
  assert.equal((await a.legacy('diary')).statusCode,200);
  const b=await start();
  await b.worker.tick();
  assert.equal(b.calls.length,0);
  assert.deepEqual(stats(b.repo),[1,0,1]);
});
test('no history, exhausted attempts, absent permission or missing proof produce zero requests',async t=>{
  for(const [s,options] of [[{...state(),messages:[]},{}],
    [{...state(),settings:{dailyGenAttempts:{'a|schedule|2026-06-01':{attempts:3}}}},{}],
    [state(),{permission:()=>undefined}],[state(),{verifiedHead:undefined}],[state(),{drained:false}]]){
    const a=await (await fixture(t,s))(options);
    await a.worker.tick();
    assert.equal(a.calls.length,0);
    assert.deepEqual(stats(a.repo),[0,0,0]);
  }
});
test('schedule: explicit malformed output consumes persisted budget across restart, no fourth send',async t=>{
  const start=await fixture(t);
  let ms=now;
  const a=await start({now:()=>ms},()=>reply('invalid'));
  await wait(()=>runs(a.repo)[0]?.failures===1);
  ms+=60000;await a.worker.tick();
  assert.equal(a.calls.length,2);
  ms+=60000;
  const b=await start({now:()=>ms},()=>reply('invalid'));
  await wait(()=>runs(b.repo)[0]?.failures===3);
  ms+=60000;await b.worker.tick();
  assert.equal(b.calls.length,1);
  assert.deepEqual(stats(b.repo),[0,0,3]);
});

import {activeSchedule,calendar} from '../dist/core/daily-input.js';

for(const kind of ['schedule','diary']){
  test('PRIVATE daily keeps whole dialogue, real character identity and relationship for '+kind,async t=>{
    const s=state(),role=s.roles[0];
    Object.assign(role,{remark:'Display label',nickname:'River',gender:'Synthetic',relation:'老友',
      bs:'  '+('x'.repeat(4100))+'\nOriginal ending  ',prompt:'  Keep this line.  '});
    const utterance='  '+('a'.repeat(997))+'🪴\nFinal sentence.  ';
    Object.assign(s.messages[0],{text:utterance,kind:'voiceMessage'});
    const a=await (await fixture(t,s))({modes:{[kind]:'server'}},()=>reply(kind==='diary'?'Today.':schedule));
    await wait(()=>runs(a.repo)[0]?.state==='done');
    const [{messages,tools}]=a.calls;
    const history=messages.find(m=>m.content.startsWith('  aaa'));
    assert.equal(history?.content,utterance);
    const persona=JSON.parse(messages.find(m=>m.content.startsWith('Persona\n')).content.slice('Persona\n'.length));
    assert.equal(persona.name,role.name);
    assert.equal(persona.nickname,role.nickname);
    assert.equal(persona.gender,role.gender);
    assert.equal(persona.relation,role.relation);
    assert.equal(persona.background,role.bs);
    assert.equal(persona.prompt,role.prompt);
    assert.equal(tools,undefined);
    await a.worker.tick();
    assert.equal(a.calls.length,1);
  });
  test('PRIVATE daily never sends a fragment when the only source exceeds the '+kind+' budget',async t=>{
    const s=state();
    s.messages[0].text='平'.repeat(9300);
    const a=await (await fixture(t,s))({modes:{[kind]:'paused'}});
    a.worker.change(kind,'server');
    await a.worker.tick();
    assert.equal(a.calls.length,0);
    assert.deepEqual(stats(a.repo),[0,0,0]);
  });
}

test('PRIVATE daily omits an oversized persona field without dropping the remaining identity',async t=>{
  const s=state();
  Object.assign(s.roles[0],{bs:'海'.repeat(10000),relation:'old friends',personality:'gentle'});
  const a=await (await fixture(t,s))();
  await wait(()=>runs(a.repo)[0]?.state==='done');
  const raw=a.calls[0].messages.find(m=>m.content.startsWith('Persona\n'));
  const persona=JSON.parse(raw.content.slice('Persona\n'.length));
  assert.equal(persona.name,'A');
  assert.equal(persona.relation,'old friends');
  assert.equal(persona.personality,'gentle');
  assert.equal(persona.background,undefined);
});

test('PRIVATE daily exposes exactly the active slot at all eight local boundaries',async t=>{
  const a=await (await fixture(t))();
  await wait(()=>runs(a.repo)[0]?.state==='done');
  const zone='Asia/Hong_Kong',day='2026-06-01',date=calendar(zone);
  const read=at=>activeSchedule(a.repo.db,'a',zone,at,date(at).schedule);
  const hours=['00','05','08','11','14','17','20','23'];
  for(const [i,hour] of hours.entries()){
    const at=Date.parse(day+'T'+hour+':00:00+08:00');
    assert.equal(read(at-1),i?'walk '+hours[i-1]:undefined);
    assert.equal(read(at),'walk '+hour);
    assert.equal(activeSchedule(a.repo.db,'other',zone,at,day),undefined);
  }
  assert.equal(read(Date.parse('2026-06-02T00:00:00+08:00')),undefined);
});

test('calendar: midnight, diary cutoff and DST follow the browser zone',()=>{
  const ny=calendar('America/New_York');
  assert.deepEqual(ny(Date.parse('2026-03-08T04:59Z')),{schedule:'2026-03-07',diary:'2026-03-07'});
  assert.deepEqual(ny(Date.parse('2026-03-08T05:00Z')),{schedule:'2026-03-08',diary:'2026-03-07'});
  assert.equal(ny(Date.parse('2026-03-08T23:59Z')).diary,'2026-03-07');
  assert.equal(ny(Date.parse('2026-03-09T00:00Z')).diary,'2026-03-08');
  assert.deepEqual(ny(Date.parse('2026-11-01T05:30Z')),ny(Date.parse('2026-11-01T06:30Z')));
  assert.equal(ny(Date.parse('2026-11-02T00:59Z')).diary,'2026-10-31');
  assert.equal(ny(Date.parse('2026-11-02T01:00Z')).diary,'2026-11-01');
});
test('diary only: original text, same-day 40, legacy schedule stays available',async t=>{
  const s=state();
  s.messages=Array.from({length:45},(_,i)=>({...s.messages[0],id:'d'+i,text:'文本'+i,createdAt:now-50000+i}));
  s.messages[44].createdAt=now-86400000;
  const start=await fixture(t,s);
  const a=await start({modes:{diary:'server'}},()=>reply('今天\n日记原文'));
  await wait(()=>runs(a.repo)[0]?.state==='done');
  assert.deepEqual(a.calls[0].messages.filter(m=>m.content.startsWith('文本')).map(m=>m.content),s.messages.slice(4,44).map(m=>m.text));
  assert.equal(a.repo.life.read('a').collections.diary[0].payload.text,'今天\n日记原文');
  assert.equal((await a.legacy('diary')).statusCode,409);
  assert.deepEqual(stats(a.repo),[0,1,1]);
  assert.equal((await a.legacy('schedule')).statusCode,200);
});
test('managed browser and server share durable ownership, no repeat on lost response or rollback',async t=>{
  const start=await fixture(t);
  const a=await start({modes:{schedule:'browser',diary:'paused'}});
  await Promise.all([sync(a),sync(a),a.worker.tick(),a.legacy('schedule')]);
  assert.equal(a.calls.length,1);
  assert.deepEqual(stats(a.repo),[1,0,1]);
  a.worker.change('schedule','paused');a.worker.change('schedule','server');
  await a.worker.tick();
  a.worker.change('schedule','paused');a.worker.change('schedule','browser');
  await sync(a);
  assert.equal(a.calls.length,1);
  assert.deepEqual(stats(a.repo),[1,0,1]);
});
test('20:00 selects a distinct day and existing result suppresses further dispatch',async t=>{
  const s=state();
  s.messages.push({...s.messages[0],createdAt:now-86400000,id:'old',text:'yesterday'});
  let ms=now-61000;
  const a=await (await fixture(t,s))({modes:{diary:'server'},now:()=>ms},()=>reply('daily'));
  await wait(()=>stats(a.repo)[1]===1);
  ms=now;await a.worker.tick();
  assert.deepEqual(a.repo.life.read('a').collections.diary.map(r=>r.payload.day),['2026-05-31','2026-06-01']);
  assert.deepEqual(stats(a.repo),[0,2,2]);
  assert.equal(a.calls.length,2);
});

import {writeFile,copyFile} from 'node:fs/promises';
import {recoverGeneration,replayFrozen} from '../dist/business/recovery.js';

test('browser rollback cannot retry an uncertain dispatch; a fresh authority must prove the final tip',async t=>{
  const start=await fixture(t);
  const a=await start({},()=>{throw Error('lost after send')});
  await wait(()=>runs(a.repo)[0]?.state==='unknown');
  a.worker.change('schedule','paused');
  a.worker.change('schedule','browser');
  await sync(a);
  assert.deepEqual([a.calls.length,...stats(a.repo)],[1,0,0,0]);
  const b=await start();
  await b.worker.tick();
  assert.equal(runs(b.repo)[0].state,'unknown');
  assert.equal(b.calls.length,0);
  const c=await start({verifiedHead:{...b.authority,sequence:0,digest:'invalid'}});
  assert.throws(()=>c.worker.change('schedule','server'));
  assert.equal(c.calls.length,0);
});

test('changed role, history, grant, zone or ownership discards in-flight output and preserves sent fact',async t=>{
  for(const reason of ['edit','revoke','delete','profile','permission','zone','handover','commit']){
    const start=await fixture(t),gate=Promise.withResolvers();
    let grant='initial';
    const a=await start({permission:()=>grant},async()=>{await gate.promise;return reply(schedule)});
    await wait(()=>a.calls.length===1);
    const {repo,worker}=a;
    assert.equal(runs(repo)[0].state,'sent');
    assert.equal(repo.db.isTransaction,false);
    if(reason==='edit')repo.transaction(()=>repo.db.exec("UPDATE messages SET payload=json_set(payload,'$.text','new')"));
    if(reason==='revoke')repo.transaction(()=>repo.db.exec("UPDATE messages SET payload=json_set(payload,'$.revoked',1)"));
    if(reason==='delete')repo.transaction(()=>repo.db.exec('UPDATE messages SET deleted=1'));
    if(reason==='profile')repo.transaction(()=>repo.db.exec('UPDATE profiles SET revision=revision+1'));
    if(reason==='permission')grant=undefined;
    if(reason==='zone')await a.post('/api/v1/business/character-daily',{zone:'Asia/Tokyo'});
    if(reason==='handover'){
      worker.change('schedule','paused');
      assert.throws(()=>worker.change('schedule','browser'),/Drain/);
    }
    if(reason==='commit')repo.db.exec("CREATE TEMP TRIGGER interrupt_save BEFORE INSERT ON role_schedules BEGIN SELECT RAISE(ABORT,'synthetic'); END");
    gate.resolve();
    await wait(()=>runs(repo)[0]?.state==='unknown');
    await worker.tick();
    assert.deepEqual([a.calls.length,...stats(repo)],[1,0,0,0],reason);
  }
});

test('frozen E3 restoration retains successful and uncertain keys and does not repeat archive or dispatch',async t=>{
  const start=await fixture(t);
  const a=await start({modes:{schedule:'paused',diary:'paused'}},calls=>{
    if(calls.length===1)return reply(schedule);
    throw Error('lost');
  });
  const {repo,root,authority,worker}=a;
  const base=join(root,'early'),target=join(root,'restored');
  await backupLibrary(repo,base);
  worker.change('schedule','server');worker.change('diary','server');
  await worker.tick();
  assert.deepEqual(runs(repo).map(r=>r.state),['unknown','done']);
  const final=repo.watermark(),history=join(livePath(a),'history.sqlite3');
  await a.app.close();
  await recoverGeneration(base,target,history,join(livePath(a),'recovery-media'),final);
  assert.equal(await replayFrozen(target,history,join(livePath(a),'recovery-media'),final),0);
  const copy=join(root,'history-copy');
  await copyFile(history,copy);
  const db=new ProfileRepository(join(target,'snow-phone-business.sqlite3'),join(target,'media'),{generation:authority.generation,path:copy});
  const models=new ConfigRepository(':memory:');
  let n=0;
  try{
    const {CharacterDaily}=await import('../dist/core/character-daily.js');
    const recovered=new CharacterDaily(db,models,async()=>{n++;return reply(schedule)},
      {verifiedHead:final,drained:true,modes:{schedule:'server',diary:'server'},zone:'UTC',permission:()=> 'grant',now:()=>now},false);
    assert.deepEqual(runs(db).map(r=>r.state),['unknown','done']);
    assert.deepEqual(stats(db),[1,0,1]);
    await recovered.tick();
    assert.equal(n,0);
  }finally{db.close();models.close()}
});
function livePath(a){return join(a.live,a.authority.generation)}

test('a process restart after durable sent and before a response never resends',async t=>{
  const start=await fixture(t),gate=Promise.withResolvers();
  const a=await start({},async()=>{await gate.promise;return reply(schedule)});
  await wait(()=>a.calls.length===1);
  await writeFile(join(a.live,'switch.pending'),'{}');
  await a.app.close();
  gate.resolve();
  await rm(join(a.live,'switch.pending'));
  const b=await start();
  assert.equal(runs(b.repo)[0].state,'unknown');
  assert.deepEqual([b.calls.length,...stats(b.repo)],[0,0,0,0]);
});

import {createServer} from 'node:net';
import {chromium} from 'playwright';
async function freePort(){
  const socket=createServer();
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
  const {port}=socket.address();
  await new Promise(resolve=>socket.close(resolve));
  return port;
}
async function openPage(browser,origin){
  const page=await browser.newPage({timezoneId:'UTC'});
  page.setDefaultTimeout(7000);
  await page.clock.setFixedTime(new Date(now));
  page.on('dialog',d=>d.dismiss());
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin||url.pathname.startsWith('/api/music'))return route.abort();
    if(!route.request().isNavigationRequest())return route.continue();
    const res=await route.fetch();
    const html=probePhone((await res.text()),
      'globalThis.dailyFixture={state,refreshCharacterDaily,refreshPlannedDesktopNote,go,readCharacterActivity};');
    await route.fulfill({response:res,body:html});
  });
  await page.goto(origin);
  await page.waitForLoadState('networkidle');
  await page.waitForFunction(()=>Boolean(globalThis.dailyFixture?.state));
  assert.deepEqual(errors,[]);
  assert.ok(await page.evaluate(()=>Boolean(globalThis.dailyFixture)));
  return page;
}
// A slow page can reach the desktop note timer before the daily worker runs.
// Seed today's note so these tests count only schedule and diary requests.
const dailyBrowserState=()=>({...state(),desktopNotes:[{id:'today',roleId:'a',createdAt:now,text:'Synthetic note'}]});
test('Chromium exit: service handles schedule and diary, page reload reads timeline, detail and private chat',async t=>{
  const start=await fixture(t,dailyBrowserState());
  const port=await freePort();
  const a=await start({modes:{schedule:'paused',diary:'paused'}},calls=>reply(calls.length===1?schedule:'合成日记原文'),port);
  const origin=await a.app.listen({host:'127.0.0.1',port});
  let browser=await chromium.launch();
  t.after(()=>browser.close());
  await openPage(browser,origin);
  await browser.close();
  assert.equal(browser.isConnected(),false);
  a.worker.change('schedule','server');
  await a.worker.tick();
  assert.deepEqual(stats(a.repo),[1,0,1]);
  a.worker.change('diary','server');
  await a.worker.tick();
  assert.deepEqual(stats(a.repo),[1,1,2]);
  browser=await chromium.launch();
  const page=await openPage(browser,origin);
  await page.evaluate(()=>globalThis.dailyFixture.go('chat','a'));
  assert.equal(await page.evaluate(()=>globalThis.dailyFixture.readCharacterActivity(globalThis.dailyFixture.state.roles[0],new Date())),'walk 20');
  await page.locator('.chat-diary-notice').first().click();
  assert.match(await page.locator('dialog.character-diary').innerText(),/合成日记原文/);
  await page.locator('dialog.character-diary button').first().click();
  await page.route('**/api/v1/b2/private-chat',route=>route.abort());
  await page.locator('#chatForm textarea[name=message]').fill('测试日程');
  const req=page.waitForRequest(r=>r.url().endsWith('/api/v1/b2/private-chat'));
  await page.locator('#chatForm button[type=submit]').click();
  assert.equal((await req).postDataJSON().input.app.characterActivity,'walk 20');
  assert.equal(a.calls.length,2);
});
test('two live tabs refresh only managed fields and never duplicate the server archive',async t=>{
  const port=await freePort(),start=await fixture(t,dailyBrowserState());
  const a=await start({modes:{schedule:'browser',diary:'paused'}},()=>reply(schedule),port);
  const origin=await a.app.listen({host:'127.0.0.1',port});
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const tabs=await Promise.all([openPage(browser,origin),openPage(browser,origin)]);
  await Promise.all([...tabs.map(p=>p.evaluate(()=>globalThis.dailyFixture.refreshCharacterDaily())),a.legacy('schedule'),a.worker.tick()]);
  await Promise.all(tabs.map(p=>p.evaluate(()=>globalThis.dailyFixture.refreshCharacterDaily())));
  for(const p of tabs)assert.equal(await p.evaluate(()=>globalThis.dailyFixture.state.roles[0].chatDaily.schedule?.text),schedule);
  assert.deepEqual([a.calls.length,...stats(a.repo)],[1,1,0,1]);
});

test('managed writes reject stale direct, page and archive submissions; old budgets survive trimming',async t=>{
  const s=state();
  s.settings.dailyGenAttempts={'a|schedule|2026-06-01':{attempts:3}};
  const a=await (await fixture(t,s))({modes:{schedule:'paused'}});
  const put=(route,payload)=>a.app.inject({url:'/api/v1/business/'+route,method:'PUT',headers:a.headers,payload});
  const body={operationId:randomUUID(),changes:[{action:'save',role:'a',domain:'schedule',id:'a',expectedRevision:0,
    payload:{day:'2026-06-01',createdAt:now,text:schedule}}]};
  const page=change=>put('page',{generation:a.authority.generation,sequence:a.repo.pageHead().sequence,changes:[change]});
  assert.equal((await put('character-life',body)).statusCode,409);
  assert.equal((await page({type:'life',body})).statusCode,409);
  assert.equal((await page({type:'archive',body:{operationId:randomUUID(),value:{id:'model-output:x',
    feature:'character-schedule',recordType:'model-output'}}})).statusCode,409);
  assert.equal(runs(a.repo)[0].failures,3);
  a.repo.transaction(()=>a.repo.db.exec("UPDATE app_records SET deleted=1 WHERE domain='daily-attempt'"));
  a.worker.change('schedule','server');
  await a.worker.tick();
  assert.deepEqual([a.calls.length,...stats(a.repo)],[0,0,0,0]);
  assert.equal(runs(a.repo)[0].failures,3);
});
test('cross-midnight output cannot replace the next local day; next date gets its own key',async t=>{
  let ms=now;
  const gate=Promise.withResolvers();
  const a=await (await fixture(t))({now:()=>ms},async()=>{await gate.promise;return reply(schedule)});
  await wait(()=>a.calls.length===1);
  ms+=86400000;
  gate.resolve();
  await wait(()=>runs(a.repo)[0]?.state==='unknown');
  await a.worker.tick();
  assert.deepEqual(runs(a.repo).map(row=>[row.day,row.state]),[['2026-06-01','unknown'],['2026-06-02','done']]);
  assert.deepEqual([a.calls.length,...stats(a.repo)],[2,1,0,1]);
});
test('simultaneous workers and tabs cannot resend after a lost browser response',async t=>{
  const gate=Promise.withResolvers();
  const a=await (await fixture(t))({modes:{schedule:'browser'}},async()=>{await gate.promise;return reply(schedule)});
  const first=sync(a);
  // Start the first request before racing the other owners.
  const pending=Promise.resolve(first);
  await wait(()=>a.calls.length===1);
  await Promise.all([sync(a),a.legacy('schedule'),a.worker.tick()]);
  gate.resolve();
  await pending;
  await sync(a);
  assert.deepEqual([a.calls.length,...stats(a.repo)],[1,1,0,1]);
});
test('two roles have distinct durable keys and the second role never sees the first history',async t=>{
  const s=state();
  s.roles.push({id:'b',name:'B'});
  s.messages.push({...s.messages[0],role:'b',id:'b-message',text:'other-private'});
  const a=await (await fixture(t,s))();
  await wait(()=>stats(a.repo)[0]===2);
  assert.equal(a.calls.length,2);
  assert.equal(a.calls.filter(c=>JSON.stringify(c).includes('other-private')).length,1);
  assert.equal(a.calls.filter(c=>JSON.stringify(c).includes('"原文"')).length,1);
  assert.deepEqual(runs(a.repo).map(r=>r.role).sort(),['a','b']);
});
test('a real service interval fires after Chromium closes without a browser wakeup',async t=>{
  const port=await freePort(),start=await fixture(t,dailyBrowserState());
  const a=await start({modes:{schedule:'paused',diary:'paused'}},calls=>reply(calls.length===1?schedule:'后台日记'),port);
  const origin=await a.app.listen({host:'127.0.0.1',port});
  const browser=await chromium.launch();
  try{
    const page=await openPage(browser,origin);
    await page.evaluate(()=>globalThis.dailyFixture.refreshPlannedDesktopNote(Date.now()));
    assert.equal(a.calls.length,0,'A desktop timer must not use the daily worker fixture');
  }finally{await browser.close()}
  assert.equal(browser.isConnected(),false);
  a.worker.change('schedule','server');
  a.worker.change('diary','server');
  const deadline=Date.now()+70000;
  while(stats(a.repo)[2]<2&&Date.now()<deadline)await new Promise(r=>setTimeout(r,250));
  assert.deepEqual([a.calls.length,...stats(a.repo)],[2,1,1,2]);
});

test('a stale restoration without matching proof cannot submit even a fresh key',async t=>{
  const start=await fixture(t);
  const a=await start({verifiedHead:{generation:'stale',sequence:42,digest:'invalid'}});
  await a.worker.tick();
  await sync(a);
  assert.equal((await a.legacy('schedule')).statusCode,409);
  assert.deepEqual([a.calls.length,...stats(a.repo)],[0,0,0,0]);
});

test('Chromium loses the response after commit and reads the result on retry',async t=>{
  const port=await freePort(),start=await fixture(t,dailyBrowserState());
  const a=await start({modes:{schedule:'browser',diary:'paused'}},()=>reply(schedule),port);
  const origin=await a.app.listen({host:'127.0.0.1',port});
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await openPage(browser,origin);
  let dropped=0;
  await page.route('**/api/v1/business/character-daily',async route=>{
    await route.fetch();
    dropped++;
    await route.abort();
  },{times:1});
  await page.evaluate(()=>globalThis.dailyFixture.refreshCharacterDaily().catch(()=>{}));
  assert.equal(dropped,1);
  assert.deepEqual([a.calls.length,...stats(a.repo)],[1,1,0,1]);
  await page.evaluate(()=>globalThis.dailyFixture.refreshCharacterDaily());
  assert.equal(await page.evaluate(()=>globalThis.dailyFixture.state.roles[0].chatDaily.schedule?.text),schedule);
  assert.deepEqual([a.calls.length,...stats(a.repo)],[1,1,0,1]);
});

test('query-only SQLite cannot reserve a send or create a result',async t=>{
  const a=await (await fixture(t))({modes:{schedule:'paused'}});
  a.worker.change('schedule','server');
  a.repo.db.exec('PRAGMA query_only=ON');
  try{
    await a.worker.tick();
    assert.deepEqual([a.calls.length,...stats(a.repo),runs(a.repo).length],[0,0,0,0,0]);
  }finally{a.repo.db.exec('PRAGMA query_only=OFF')}
});

test('P2 fixed offsets never enable a controller',async t=>{
  const start=await fixture(t);
  for(const zone of ['+08:00','-0330','+00','Bad/Zone']){
    const a=await start({zone});
    await a.worker.tick();
    assert.equal(a.repo.db.prepare('SELECT owner FROM daily_control').get().owner,'paused');
    assert.equal(a.calls.length,0);
  }
});

test('P2 confirmed refusal uses the shared bounded budget but ambiguous errors never retry',async t=>{
  for(const status of [429,401,402,403,404,503,408,500,502,504]){
    const refused=status<500&&status!==408;
    let ms=now;
    const a=await (await fixture(t))({now:()=>ms},()=>new Response('',{status}));
    await wait(()=>runs(a.repo)[0]?.state && runs(a.repo)[0].state!=='sent');
    assert.equal(runs(a.repo)[0].failures,refused?1:0);
    ms+=59999;await a.worker.tick();
    assert.equal(a.calls.length,1);
    for(let i=0;i<4;i++){ms+=60000;await a.worker.tick()}
    assert.equal(a.calls.length,refused?3:1);
    assert.equal(runs(a.repo)[0].state,refused?'ready':'unknown');
    assert.deepEqual(stats(a.repo),[0,0,0]);
  }
});

test('P2 one broken grant cannot starve another role or the next kind',async t=>{
  const s=state();
  s.roles.push({id:'b',name:'B'});
  s.messages.push({...s.messages[0],role:'b',id:'b-message',text:'B only'});
  const a=await (await fixture(t,s))({modes:{schedule:'server',diary:'server'},permission:role=>{
    if(role==='a')throw Error('bad grant');
    return 'v1';
  }});
  await a.worker.tick();
  await a.worker.tick();
  assert.deepEqual(runs(a.repo).map(r=>[r.role,r.kind,r.state]),[['b','diary','done'],['b','schedule','done']]);
  assert.deepEqual([a.calls.length,...stats(a.repo)],[2,1,1,2]);
});

test('Time-aware schedules follow the ongoing conversation across a clock tick',async t=>{
  const s=state();
  s.settings.behavior2=true;
  s.roles[0].prompt='Night shift baker';
  s.messages[0].text='I am still here. How are the pastries?';
  const start=await fixture(t,s);
  let clock=now;
  const a=await start({now:()=>clock,zone:'Asia/Hong_Kong'},()=>{
    clock+=60000;
    return reply(schedule);
  });
  await wait(()=>runs(a.repo)[0]?.state==='done');
  assert.equal(a.calls.length,1);
  const content=a.calls[0].messages.map(m=>m.content).join('\n');
  for(const expected of ['Night shift baker',s.messages[0].text,'"localTime":"04:01"',
    '"lastMessageAt":"2026-06-02 04:00"','keep the character awake','Never invent a sent message'])
    assert.ok(content.includes(expected),expected);
});
