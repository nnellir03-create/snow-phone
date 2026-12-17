import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {EventEmitter} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {OBAdapter,CharacterMemoryManager} from '../dist/memory/ob.js';

async function all(tasks){
  const results=await Promise.allSettled(tasks);
  for(const r of results)if(r.status==='rejected')throw r.reason;
}
test('isolated OB runtimes',async t=>{
  const roles=['Alpha','Beta','Gamma'];
  const words={Alpha:'xyzzylarch',Beta:'quokkafern',Gamma:'tungstenpuff'};
  const config={root:mkdtempSync(join(tmpdir(),'snow-phone-stdio-')),python:process.env.SNOW_PHONE_OB_PYTHON,server:process.env.SNOW_PHONE_OB_SERVER};
  const manager=new CharacterMemoryManager(config,id=>roles.includes(id),()=> 'synthetic');
  t.after(()=>manager.close());
  await all(roles.map(role=>manager.run(role,'write',async ob=>{
    const key=words[role];
    await ob.hold(key,'Synthetic','event',6,'synthetic');
    const rows=await ob.list();
    assert.deepEqual((await ob.search(key)).map(row=>row.content),[key]);
    assert.deepEqual(rows.map(row=>row.content),[key]);
    await ob.letterWrite(role+'Letter','Synthetic');
  })));
  await manager.close();
  await all(roles.map(role=>manager.run(role,'verify',async ob=>{
    const letters=await ob.letterRead('');
    assert.ok(letters.includes(role+'Letter'));
    for(const other of roles.filter(r=>r!==role)){
      assert.ok(!letters.includes(other+'Letter'));
      assert.deepEqual(await ob.search(words[other]),[]);
    }
    const [{id}]=await ob.list();
    await ob.hold(role+'UniqueWord','Shared suffix','event',5,'example');
    for(const other of roles.filter(r=>r!==role)){
      const matches=await ob.search(other+'UniqueWord');
      assert.ok(matches.every(row=>[words[role],role+'UniqueWord'].includes(row.content)));
    }
    await ob.anchor(id,true);
    assert.ok((await ob.get(id)).anchor);
    await ob.anchor(id,false);
    await ob.archive(id);
    assert.ok((await ob.get(id)).archived);
    await ob.restore(id);
    assert.equal((await ob.get(id)).archived,false);
  })));
});

test('a second manager cannot enter an occupied character space',async t=>{
  const config={root:mkdtempSync(join(tmpdir(),'memory-exclusive-')),python:process.env.SNOW_PHONE_OB_PYTHON,server:process.env.SNOW_PHONE_OB_SERVER};
  const open=()=>new CharacterMemoryManager(config,()=>true,()=> 'synthetic');
  const first=open(),second=open();
  t.after(async()=>{await first.shutdown();await second.shutdown()});
  await first.run('Alpha','initial',ob=>ob.health());
  await assert.rejects(second.run('Alpha','duplicate',async()=>true));
  await first.shutdown();
  await second.run('Alpha','recovered',ob=>ob.health());
});

function lifecycle(){
  const config={root:mkdtempSync(join(tmpdir(),'memory-lease-')),python:process.env.SNOW_PHONE_OB_PYTHON,server:process.env.SNOW_PHONE_OB_SERVER};
  const open=()=>new OBAdapter(config,'Alpha','synthetic');
  const manager=new CharacterMemoryManager(config,()=>true,()=> 'synthetic');
  return {open,manager};
}
function substitute(adapter,terminate){
  const child=new EventEmitter();
  child.stdin={write(){}};
  child.kill=terminate;
  adapter.process=child;
  return child;
}
for(const result of ['delayed','false','throw'])test('writer lease remains held until exit: '+result,async()=>{
  const {open}=lifecycle(),first=open();
  let kills=0;
  const child=substitute(first,()=>{
    kills++;
    if(result==='throw')throw Error('not terminated');
    if(result==='delayed')setTimeout(()=>child.emit('exit',0),50);
    return result==='delayed';
  });
  const closing=first.close();
  assert.throws(open,/busy/);
  assert.equal(first.close(),closing);
  assert.equal(kills,1);
  if(result!=='delayed'){
    child.emit('close',null);
    await delay(55);
    assert.throws(open,/busy/);
    child.emit('exit',0);
  }
  await closing;
  await assert.rejects(first.health(),/closed/);
  await open().close();
});
test('writer lease survives RPC timeout until shutdown sees exit',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {open,manager}=lifecycle();
  let child,adapter,kills=0;
  await manager.run('Alpha','fake',async ob=>{
    adapter=ob;
    child=substitute(ob,()=>{kills++;return false});
    ob.ready=Promise.resolve();
  });
  const ping=adapter.health();
  await Promise.resolve();
  t.mock.timers.tick(20000);
  await assert.rejects(ping,/unavailable/);
  const done=manager.shutdown();
  await Promise.resolve();
  assert.throws(open,/busy/);
  await assert.rejects(manager.run('Alpha','late',async()=>true));
  child.emit('exit',0);
  await done;
  assert.equal(kills,1);
  await open().close();
});
test('writer lease survives idle retirement and joins repeated shutdown',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {open,manager}=lifecycle();
  const child=await manager.run('Alpha','idle',async ob=>substitute(ob,()=>true));
  t.mock.timers.tick(300000);
  assert.throws(open,/busy/);
  let finished=false;
  const close=manager.shutdown().then(()=>{finished=true});
  const again=manager.shutdown();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(finished,false);
  child.emit('exit',0);
  await Promise.all([close,again]);
  await open().close();
});

test('writer lease blocks reuse during stop and supports a new runtime after exit',async()=>{
  const {open}=lifecycle(),ob=open();
  const child=substitute(ob,()=>false);
  const stop=ob.stop();
  assert.equal(ob.stop(),stop);
  await assert.rejects(ob.health(),/stopping/);
  assert.throws(open,/busy/);
  child.emit('exit',0);
  await stop;
  try{await ob.health()}finally{await ob.close()}
  await open().close();
});
test('writer lease handles a failed spawn without leaving a phantom writer',async()=>{
  const {open}=lifecycle(),ob=open();
  ob.config.python=join(ob.base,'missing-interpreter');
  await assert.rejects(ob.health());
  await ob.close();
  await open().close();
});

test('Linux frozen OB releases its pipes and restarts without replay',{skip:process.platform!=='linux'},async t=>{
  const {manager,open}=lifecycle();
  const get=role=>manager.run(role,'check',async ob=>{await ob.health();return ob});
  const a=await get('Alpha');
  const child=a.process;
  t.after(async()=>{
    if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');
    await manager.shutdown();
  });
  await a.hold('synthetic frost','Frost','event',6,'synthetic');
  const beta=(await get('Beta')).process;
  assert.ok(child.kill('SIGSTOP'));
  await delay(200);
  await assert.rejects(get('Alpha'),/OB unavailable/);
  assert.equal(a.pending.size,0);
  assert.throws(open,/busy/);
  assert.equal((await get('Beta')).process,beta);
  for(let i=0;i<80&&a.stopping;i++)await delay(100);
  assert.equal(child.signalCode,'SIGKILL');
  assert.ok(child.stdio.every(pipe=>pipe.destroyed));
  assert.equal(await get('Alpha'),a);
  assert.notEqual(a.process.pid,child.pid);
  assert.deepEqual((await a.list()).map(row=>row.content),['synthetic frost']);
});

test('Linux escalation retains the lease until exit and never targets a successor',{skip:process.platform!=='linux'},async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {open}=lifecycle(),ob=open(),signals=[];
  const attach=()=>Object.assign(substitute(ob,(signal='SIGTERM')=>{signals.push(signal);return false}),
    {pid:123,exitCode:null,signalCode:null});
  const first=attach(),stop=ob.stop();
  first.emit('exit',0);
  await stop;
  const second=attach();
  t.mock.timers.tick(3000);
  assert.deepEqual(signals,['SIGTERM']);
  const close=ob.close();
  assert.equal(ob.close(),close);
  t.mock.timers.tick(1999);
  assert.equal(signals.length,2);
  t.mock.timers.tick(1);
  assert.deepEqual(signals,['SIGTERM','SIGTERM','SIGKILL']);
  t.mock.timers.tick(10000);
  assert.equal(signals.length,3);
  assert.throws(open,/busy/);
  second.emit('exit',null,'SIGKILL');
  await close;
  await open().close();
});
