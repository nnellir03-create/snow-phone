import {mkdtempSync} from 'node:fs';
import {writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright';
import {MemoryScheduler} from '../dist/memory/jobs.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import Fastify from 'fastify';
import snapshot from '../../storage/snapshot.js';
import {BackgroundQueue,registerBackground} from '../dist/core/background.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {openAuthority,publishCandidate} from '../dist/business/authority.js';
import {importCandidate,auditCandidate} from '../dist/business/migration-audit.js';
import {backupLibrary} from '../dist/business/library-backup.js';

const key={kind:'local',event:'once'};
const task={...key,due:1};
const registry=(run,allows=()=>true,enabled=()=>true)=>new Map([['local',{run,allows,enabled}]]);
function seed(t){
  const repo=new ProfileRepository(':memory:');
  t.after(()=>repo.close());
  repo.db.exec("INSERT INTO profiles VALUES('char','a',0,1,'{}'),('char','b',1,1,'{}')");
  return repo;
}

test('reject an authority not bound to the repository before creating tables',async t=>{
  const repo=seed(t);
  const repository=new ConfigRepository(':memory:');
  const guard=()=>{throw Error('inactive')};
  let app;
  t.after(async()=>{if(app)await app.close();else repository.close()});
  assert.throws(()=>{app=createCore({port:8765,bootstrap:randomUUID(),repository,
    authority:{repo,guard,generation:randomUUID()},backgroundDispatch:registry(()=>'done')})},/guard/);
  assert.equal(repo.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='background_jobs'").get(),undefined);
});

test('duplicate registration fails before an additional timer or startup poll',async t=>{
  const app=Fastify();
  t.after(()=>app.close());
  let polls=0;
  const queue={tick(){polls++}};
  registerBackground(app,queue);
  assert.throws(()=>registerBackground(app,queue),/registered/);
  await app.ready();
  assert.equal(polls,1);
});

test('root and child plugin share one scheduler without cancelling newly queued work',async t=>{
  const repo=seed(t);
  const app=Fastify();
  t.after(()=>app.close());
  const next={...key,event:'follow-up'};
  const seen=[];
  const owner=new BackgroundQueue(repo,registry(job=>{
    seen.push(job.event);
    if(job.event===key.event)commands.schedule({...next,due:1});
    return 'done';
  }));
  const commands=owner.forRole('a');
  commands.schedule(task);
  const other=new BackgroundQueue(repo,new Map([['other',registry(()=>'done').get('local')]]));
  const extra=t.mock.method(other,'tick');
  const timers=t.mock.method(globalThis,'setInterval');
  let rejected;
  registerBackground(app,owner);
  app.register(async child=>{
    assert.notEqual(child,app);
    assert.equal(child.server,app.server);
    try{registerBackground(child,other)}catch(error){rejected=error}
  });
  await app.ready();
  assert.deepEqual({
    rejected:/already registered/.test(rejected?.message),
    extraPolls:extra.mock.callCount(),
    timers:timers.mock.calls.filter(call=>call.arguments[1]===15000).length,
    state:commands.query(next).state
  },{rejected:true,extraPolls:0,timers:1,state:'pending'});
  owner.tick(Date.now());
  assert.deepEqual(seen,['once','follow-up']);
  assert.equal(commands.query(next).state,'done');
});

test('role binding and independent operation grants prevent cross-role access',t=>{
  const repo=seed(t);
  const denied=new Set();
  const events=[];
  const q=new BackgroundQueue(repo,registry(job=>{events.push(job.role);return 'done'},
    (profile,action)=>!denied.has(profile.id+action)));
  const a=q.forRole('a'),b=q.forRole('b');
  denied.add('acreate');
  assert.throws(()=>a.schedule(task),/denied/);
  assert.ok(b.schedule(task));
  assert.equal(a.query(key),undefined);
  assert.throws(()=>a.query({...key,role:'b'}));
  assert.throws(()=>a.cancel({...key,role:'b'}));
  assert.throws(()=>a.schedule({...task,role:'b'}));
  denied.clear();
  assert.ok(a.schedule(task));
  denied.add('aquery');
  denied.add('acancel');
  assert.throws(()=>a.query(key),/denied/);
  assert.throws(()=>a.cancel(key),/denied/);
  denied.clear();
  denied.add('aexecute');
  q.tick(1);
  assert.deepEqual(events,['b']);
  assert.equal(a.query(key).state,'cancelled');
  assert.equal(b.query(key).state,'done');
});

test('fresh enablement and registry membership are required at dispatch',t=>{
  const repo=seed(t);
  let calls=0;
  const reg=registry(()=>{calls++;return 'done'},()=>true,row=>row.revision===1);
  const q=new BackgroundQueue(repo,reg);
  const a=q.forRole('a');
  assert.throws(()=>a.schedule({...task,kind:'missing'}),/denied/);
  assert.throws(()=>new BackgroundQueue(repo,registry(async()=>'done')),/synchronous/);
  a.schedule(task);
  repo.transaction(()=>repo.db.exec("UPDATE profiles SET revision=2 WHERE id='a'"));
  q.tick(1);
  assert.throws(()=>a.query(key),/denied/);
  q.forRole('b').schedule(task);
  new BackgroundQueue(repo,new Map([['different',reg.get('local')]])).tick(2);
  assert.equal(calls,0);
  assert.equal(repo.db.prepare("SELECT count(*) n FROM background_jobs WHERE state='cancelled'").get().n,2);
});

test('preClose stops polling before repositories close, even for a queued callback',async t=>{
  const app=Fastify();
  const native=globalThis.setInterval;
  let callback,handle,calls=0;
  const timer=t.mock.method(globalThis,'setInterval',(fn,ms,...args)=>{
    if(ms===15000){callback=fn;handle=native(fn,ms,...args);return handle}
    return native(fn,ms,...args);
  });
  registerBackground(app,{tick(){calls++}});
  app.addHook('onClose',async()=>{callback();assert.equal(calls,1)});
  await app.ready();
  timer.mock.restore();
  assert.equal(handle.hasRef(),false);
  await app.close();
  assert.equal(handle._destroyed,true);
});

test('read-only SQLite refuses activation without leaking a partial queue',t=>{
  const repo=seed(t);
  repo.db.exec('PRAGMA query_only=ON');
  assert.throws(()=>new BackgroundQueue(repo,registry(()=>'done')),/readonly/i);
  assert.equal(repo.db.isTransaction,false);
  assert.equal(repo.db.prepare("SELECT name FROM sqlite_schema WHERE name='background_jobs'").get(),undefined);
});

async function published(){
  const root=mkdtempSync(join(tmpdir(),'snow-f202-'));
  const cleanup=()=>rm(root,{recursive:true,force:true});
  const base=join(root,'backup'),live=join(root,'live');
  const seed=new ProfileRepository(join(root,'seed'),join(root,'media'));
  const state={user:{name:'Synthetic'},roles:[{id:'a',name:'A'}],messages:[],notes:[],
    wallet:{nextSalaryMonth:25000,ledger:[{id:'opening',cents:1000}]}};
  const input=await snapshot.capture({readRaw:()=>JSON.stringify(state),books:async()=>[]},'synthetic');
  try{await importCandidate(seed,input,()=>{});await backupLibrary(seed,base)}finally{seed.close()}
  await publishCandidate(live,base,await auditCandidate(base,input,root));
  return {live,cleanup};
}

test('published E3 guard is mandatory and still protects reads after a switch starts',async t=>{
  const {live,cleanup}=await published();
  const {repo,guard,generation}=await openAuthority(live);
  t.after(async()=>{repo.close();await cleanup()});
  assert.throws(()=>repo.guardWrites(()=>{}),/replace/);
  assert.throws(()=>repo.assertBackgroundAuthority(guard,randomUUID()),/generation/);
  repo.assertBackgroundAuthority(guard,generation);
  let calls=0;
  const q=new BackgroundQueue(repo,registry(()=>{calls++;return 'done'}));
  const a=q.forRole('a');
  a.schedule(task);
  await writeFile(join(live,'switch.pending'),'{}');
  for(const f of [()=>a.schedule(task),()=>a.query(key),()=>a.cancel(key),()=>q.tick(1)])
    assert.throws(f,/business_generation_inactive/);
  assert.equal(calls,0);
});

test('default startup leaves the published v7 schema alone',async t=>{
  const {live,cleanup}=await published(),authority=await openAuthority(live);
  const app=createCore({port:8765,bootstrap:randomUUID(),authority,repository:new ConfigRepository(':memory:')});
  t.after(async()=>{await app.close();await cleanup()});
  await app.ready();
  assert.equal(authority.repo.db.prepare('PRAGMA user_version').get().user_version,7);
  assert.equal(authority.repo.db.prepare("SELECT name FROM sqlite_schema WHERE name='background_jobs'").get(),undefined);
});

test('F1 and F2 each register once on the same idle host with zero provider calls',async t=>{
  const {live,cleanup}=await published(),authority=await openAuthority(live);
  const f1=t.mock.method(MemoryScheduler.prototype,'tick',()=>{});
  const f2=t.mock.method(BackgroundQueue.prototype,'tick');
  let calls=0;
  const app=createCore({port:8765,bootstrap:randomUUID(),authority,repository:new ConfigRepository(':memory:'),
    memoryConfig:{root:join(live,'synthetic-memory'),python:'disabled',server:'disabled'},
    backgroundDispatch:registry(()=>{calls++;return 'done'}),transport:()=>{calls++;throw Error('Unexpected upstream')}});
  t.after(async()=>{await app.close();await cleanup()});
  await app.ready();
  await app.ready();
  assert.equal(f1.mock.callCount(),1);
  assert.equal(f2.mock.callCount(),1);
  assert.equal(calls,0);
});

test('published Fastify runs backlog and a real delayed task after Chromium exits, once across restart',async t=>{
  const {live,cleanup}=await published();
  let app,browser,providers=0;
  const seen=[];
  t.after(async()=>{await browser?.close();await app?.close();await cleanup()});
  const authority=await openAuthority(live);
  function handlers(repo){
    return registry(job=>{
      repo.db.prepare("UPDATE profiles SET revision=revision+1 WHERE kind='char' AND id=?").run(job.role);
      seen.push(job.event);
      return 'done';
    });
  }
  const a=new BackgroundQueue(authority.repo,handlers(authority.repo)).forRole('a');
  a.schedule(task);
  const socket=createServer();
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
  const {port}=socket.address();
  await new Promise(resolve=>socket.close(resolve));
  function host(auth){
    return createCore({port,authority:auth,bootstrap:randomUUID(),repository:new ConfigRepository(':memory:'),
      backgroundDispatch:handlers(auth.repo),transport:()=>{providers++;throw Error('Unexpected upstream')}});
  }
  app=host(authority);
  const url=await app.listen({host:'127.0.0.1',port});
  assert.deepEqual(seen,['once']);
  browser=await chromium.launch();
  const page=await browser.newPage({javaScriptEnabled:false});
  await page.route('**/*',r=>r.request().url()===url+'/'?r.continue():r.abort());
  assert.equal((await page.goto(url)).status(),200);
  await browser.close();
  assert.equal(browser.isConnected(),false);
  const delayed={kind:'local',event:'after-close'};
  a.schedule({...delayed,due:Date.now()+100});
  const deadline=Date.now()+33000;
  while(a.query(delayed).state!=='done'&&Date.now()<deadline)await delay(100);
  assert.equal(a.query(delayed).state,'done');
  assert.equal(authority.repo.get('char','a').revision,3);
  await app.close();
  const next=await openAuthority(live);
  app=host(next);
  await app.ready();
  assert.deepEqual(seen,['once','after-close']);
  assert.equal(next.repo.get('char','a').revision,3);
  assert.equal(providers,0);
});
