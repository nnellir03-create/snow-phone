import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import test from 'node:test';
import Fastify from 'fastify';
import {MemoryWriter} from '../dist/memory/jobs.js';
import {MemoryService} from '../dist/memory/service.js';
import {memoryFixture} from './memory-15-fixture.mjs';

function account(t,extractor={extract:assert.fail}){
  const f=memoryFixture(t);
  // The legacy OB receipt cases run on the standalone writer. The trusted device
  // adapter still exercises the live accepted-task checks on these routes.
  const writer=new MemoryWriter(f.repo,{},extractor);
  t.after(()=>writer.shutdown());
  writer.manager.run=f.writer.manager.run;
  const service=new MemoryService(writer),routes=new Map();
  service.register({addHook(){},post(path,...args){routes.set(path,async(req,reply)=>{
    await args[0].preValidation?.(req,reply);
    return args.at(-1)(req,reply);
  })}},
    {authorize:()=>'owner'},{ready:assert.fail,allowed:assert.fail});
  const channel=randomUUID();
  let order=0,active=true;
  const bind=role=>service.bind('owner',channel,role,Date.now()+60000,++order);
  const ref=bind('A');
  function request(operation,{binding=ref,accepted=true,path='action'}={}){
    // The gateway holds this internal response while the outer page goes away.
    const raw=new EventEmitter();
    raw.headers={'x-snow-phone-accepted-task':'1'};
    if(accepted)raw[Symbol.for('snow-phone.acceptedTask')]=()=>active;
    const req={raw,headers:raw.headers,body:{ref:binding,operation}};
    return routes.get('/api/v1/business/memory/'+path)(req,{raw:new EventEmitter()});
  }
  return {...f,ref,writer,service,bind,request,logout:()=>{active=false}};
}

const denied=error=>error.status===403||error.status===401;

for(const change of ['switch','renew','header only','old binding','replace space','logout','expire','revoke','other owner','edit source']){
  test('Fastify checks the original memory role before and after waiting for a model slot: '+change,async t=>{
    let calls=0,active=true,owner='owner',admissions=0;
    const f=account(t,{async extract([message]){
      calls++;
      return [{title:'Train',content:'From A',domain:'event',importance:6,sources:[message.id]}];
    }});
    f.configure({organize:true,write:true,review:false});
    const message=f.add('Travel by train.');
    const app=Fastify();
    t.after(()=>app.close());
    app.setErrorHandler((error,_req,reply)=>reply.code(error.status??500).send({code:error.code}));
    app.addHook('onRequest',async req=>{
      if(change!=='header only')req.raw[Symbol.for('snow-phone.acceptedTask')]=()=>active;
    });
    // Like the account gateway, wait for admission in a global preHandler.
    app.addHook('preHandler',async()=>{
      admissions++;
      if(change==='replace space')f.db.prepare("UPDATE memory_runtime_registry SET space=? WHERE role_id='A'").run(randomUUID());
      else if(change==='logout')active=false;
      else if(change==='other owner')owner='another';
      else if(change==='revoke')f.configure({organize:false});
      else if(change==='edit source')f.db.prepare("UPDATE messages SET revision=revision+1,payload=json_set(payload,'$.text','Changed') WHERE id=?").run(message);
      else if(change==='expire'){
        const later=Date.now()+120000;
        t.mock.method(Date,'now',()=>later);
      }else f.bind(change==='renew'?'A':'B');
    });
    f.service.register(app,{authorize:()=>owner},{ready:assert.fail,allowed:assert.fail});
    if(change==='old binding')f.bind('B');
    const operation=change==='edit source'?{action:'save',message}:{action:'run'};
    const response=await app.inject({method:'POST',url:'/api/v1/business/memory/action',
      headers:{'x-snow-phone-accepted-task':'1'},payload:{ref:f.ref,operation}});
    const continues=change==='switch'||change==='renew';
    assert.equal(response.statusCode,continues?200:403,response.body.slice(0,120));
    assert.equal(admissions,change==='old binding'?0:1);
    assert.equal(calls,Number(continues));
    assert.deepEqual(f.records.A.map(row=>row.content),continues?['From A']:[]);
    assert.deepEqual(f.records.B,[]);
    if(!continues)assert.equal(f.db.prepare('SELECT count(*) n FROM memory_jobs').get().n,0);
  });
}

test('a task that lost its account before acceptance creates no job or OB request',async t=>{
  const f=account(t),message=f.add('Unsent plan');
  const run=t.mock.method(f.writer.manager,'run');
  f.logout();
  await assert.rejects(f.request({action:'save',message}),denied);
  assert.equal(run.mock.callCount(),0);
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_jobs').get().n,0);
});

test('an accepted export stays in its original role when another role is selected',async t=>{
  const f=account(t);
  f.remember('A journal');
  f.remember('B journal',{role:'B'});
  const run=f.writer.manager.run;
  f.writer.manager.run=(role,job,work)=>{
    f.bind('B');
    return run(role,job,work);
  };
  const data=await f.request({action:'exportMemories'},{path:'transfer'});
  assert.deepEqual(data.memories.map(row=>row.content),['A journal']);
});

for(const change of ['switch','renew','header only','revoke','logout','archive','replace space','expire']){
  test('queued memory search keeps only its accepted role and live authority: '+change,async t=>{
    const f=account(t);
    f.remember('A tea garden',{id:'same'});
    f.remember('B tea garden',{role:'B',id:'same'});
    const run=f.writer.manager.run;
    f.writer.manager.run=(role,job,work)=>run(role,job,async ob=>{
      const result=await work(ob);
      if(change==='revoke')f.configure({retrieve:false});
      else if(change==='logout')f.logout();
      else if(change==='archive')f.db.exec("UPDATE memory_runtime_registry SET archived=1 WHERE role_id='A'");
      else if(change==='replace space')f.db.prepare("UPDATE memory_runtime_registry SET space=? WHERE role_id='A'").run(randomUUID());
      else if(change==='expire'){
        const later=Date.now()+120000;
        t.mock.method(Date,'now',()=>later);
      }
      else f.bind(change==='renew'?'A':'B');
      return result;
    });
    const search={action:'search',query:'tea'};
    const response=f.request(search,{accepted:change!=='header only'});
    if(change==='switch'||change==='renew'){
      assert.deepEqual((await response).items.map(row=>row.text),['A tea garden']);
      await assert.rejects(f.request(search),{code:'memory_forbidden'});
    }else await assert.rejects(response,denied);
  });
}

for(const change of ['switch','source','revoke','logout']){
  test('organization checks the original source and grant after a model response: '+change,async t=>{
    let calls=0;
    const f=account(t,{async extract([message]){
      calls++;
      if(change==='switch')f.bind('B');
      if(change==='source')f.db.prepare('UPDATE messages SET revision=revision+1 WHERE id=?').run(message.id);
      if(change==='revoke')f.configure({organize:false});
      if(change==='logout')f.logout();
      return [{title:'Trip',content:'Travel by train',domain:'event',importance:6,sources:[message.id]}];
    }});
    f.configure({organize:true,write:true,review:false});
    f.add('I travel by train.');
    const result=f.request({action:'run'});
    if(change==='switch')await result;
    else await assert.rejects(result,change==='source'?/Source changed/:change==='revoke'?/Disabled/:denied);
    assert.equal(calls,1);
    assert.deepEqual(f.records.A.map(row=>row.content),change==='switch'?['Travel by train']:[]);
    assert.deepEqual(f.records.B,[]);
    assert.equal(f.db.prepare('SELECT count(*) n FROM memory_write_records').get().n,Number(change==='switch'));
  });
}

test('logout after manual dispatch withholds the receipt even when the original write is confirmed',async t=>{
  const f=account(t),message=f.add('Confirmed original');
  const run=f.writer.manager.run;
  f.writer.manager.run=(role,job,work)=>run(role,job,ob=>work({...ob,async hold(...args){
    const id=await ob.hold(...args);
    f.logout();
    return id;
  }}));
  await assert.rejects(f.request({action:'save',message}),denied);
  assert.deepEqual(f.records.A.map(row=>row.content),['Confirmed original']);
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_write_records').get().n,1);
});

test('a lost OB write receipt is not replayed on return and explicit retry verifies the original intent',async t=>{
  const f=account(t),message=f.add('Original train plan');
  const run=f.writer.manager.run;
  let holds=0;
  f.writer.manager.run=(role,job,work)=>run(role,job,ob=>work({...ob,async hold(...args){
    holds++;
    await ob.hold(...args);
    f.bind('B');
    throw Error('Lost OB receipt');
  }}));
  await assert.rejects(f.request({action:'save',message}),/Lost OB receipt/);
  const binding=f.bind('A');
  const {logs}=await f.request({action:'view',section:'organizer'},{binding});
  assert.equal(logs[0].type,'failed');
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_write_records').get().n,0);
  await f.request({action:'retry',job:logs[0].job},{binding});
  assert.equal(holds,1);
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_write_records').get().n,1);
  assert.deepEqual(f.records.A.map(row=>row.content),['Original train plan']);
  assert.deepEqual(f.records.B,[]);
});

for(const change of ['switch','renew','header only','old binding','replace space','logout','expire','revoke','other owner','edit source']){
  test('Account SQLite save pins the live source across admission: '+change,async t=>{
    const f=memoryFixture(t,{account:true});
    f.configure({read:true,write:true,organize:true});
    const message=f.add('Original train plan',{hours:0});
    const app=Fastify(),channel=randomUUID();
    t.after(()=>app.close());
    let active=true,owner='owner',order=0,admissions=0;
    const bind=role=>f.service.bind('owner',channel,role,Date.now()+60000,++order);
    const ref=bind('A');
    app.setErrorHandler((error,_req,reply)=>reply.code(error.status??500).send({code:error.code}));
    app.addHook('onRequest',async req=>{
      if(change!=='header only')req.raw[Symbol.for('snow-phone.acceptedTask')]=()=>active;
    });
    app.addHook('preHandler',async()=>{
      admissions++;
      if(change==='replace space')f.db.prepare("UPDATE memory_runtime_registry SET space=? WHERE role_id='A'").run(randomUUID());
      else if(change==='logout')active=false;
      else if(change==='other owner')owner='another';
      // Manual saves depend on the live source, independently of automatic extraction settings.
      else if(change==='revoke')f.db.prepare("UPDATE messages SET payload=json_set(payload,'$.revoked',json('true')) WHERE id=?").run(message);
      else if(change==='edit source')f.db.prepare("UPDATE messages SET revision=revision+1 WHERE id=?").run(message);
      else if(change==='expire'){
        const later=Date.now()+120000;
        t.mock.method(Date,'now',()=>later);
      }else bind(change==='renew'?'A':'B');
    });
    f.service.register(app,{authorize:()=>owner},{ready:assert.fail,allowed:assert.fail});
    if(change==='old binding')bind('B');
    const response=await app.inject({method:'POST',url:'/api/v1/business/memory/action',
      headers:{'x-snow-phone-accepted-task':'1'},payload:{ref,operation:{action:'save',message}}});
    const continues=change==='switch'||change==='renew';
    assert.equal(response.statusCode,continues?200:403,response.body.slice(0,120));
    assert.equal(admissions,change==='old binding'?0:1);
    assert.deepEqual(f.db.prepare('SELECT role_id FROM memory_write_records').all().map(row=>row.role_id),continues?['A']:[]);
    if(!continues)assert.equal(f.db.prepare('SELECT count(*) n FROM memory_jobs').get().n,0);
  });
}
