import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {MemoryExtractor,MemoryWriter,MemoryScheduler} from '../dist/memory/jobs.js';
import {MemoryService} from '../dist/memory/service.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';

function fixture(t,mode){
  const root=mkdtempSync(join(tmpdir(),'retry-test-'));
  const repo=new ProfileRepository(join(root,'seed.sqlite3'),undefined,
    {generation:randomUUID(),path:join(root,'history.sqlite3'),initialize:true});
  const counters={manager:0,health:0,extract:0,model:0,budget:0,hold:0};
  let enabled=false;
  const gate={owner:mode==='PRIVATE',grant:()=>enabled?'1':undefined,ticket(){counters.budget++;throw Error('unexpected budget')}};
  const extractor=new MemoryExtractor({snapshot(){counters.model++;throw Error('unexpected model')}},
    undefined,mode==='R3'?undefined:mode==='ordinary'?false:gate);
  const writer=new MemoryWriter(repo,{root},extractor);
  const db=writer.db;
  t.after(async()=>{await writer.manager.close();repo.close();rmSync(root,{recursive:true,force:true})});
  const rows=[];
  const ob={async health(){counters.health++},async list(){return rows},
    async hold(content,title,domain,importance,tag,check){
      check();counters.hold++;
      rows.push({id:randomUUID(),content,title,domain:[domain],importance,tags:[tag],created:'2026-01-01',anchor:false,pinned:false,archived:false,hidden:false});
    }};
  writer.manager.run=async(role,job,fn)=>{counters.manager++;return fn(ob)};
  repo.transaction(()=>{
    db.prepare("INSERT INTO app_records(id,ordinal,revision,payload,domain) VALUES('settings',0,1,?,'remaining-app')")
      .run(JSON.stringify({behavior0:true,behavior1:true}));
    db.exec("INSERT INTO profiles VALUES('char','a',0,1,'{}')");
    db.prepare("INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload) VALUES('m','a',0,1,'user','t',?)")
      .run(JSON.stringify({text:'synthetic',createdAt:1}));
  });
  writer.initialize();
  repo.transaction(()=>db.prepare("UPDATE memory_settings SET value=? WHERE role_id='a'")
    .run(JSON.stringify({...writer.permissions('a').value,organize:true,retry:true,write:true,review:false})));
  const service=new MemoryService(writer);
  const ref=service.bind('owner',randomUUID(),'a',Date.now()+60000,1);
  const act=action=>service.handle('owner',ref,{action,job:'job',message:'m'});
  const seed=(state='failed',cached=false)=>repo.transaction(()=>{
    db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created,attempts,retry_at,candidates) VALUES('a','job','auto',?,1,2,0,?)")
      .run(state,cached?JSON.stringify([{title:'sample',content:'synthetic',importance:5,domain:'event',sources:['m']}]):null);
    db.exec("INSERT INTO memory_source_map VALUES('a','job','m',1)");
  });
  const original=extractor.extract.bind(extractor);
  extractor.extract=async(...args)=>{
    counters.extract++;
    if(!extractor.allowed('a'))return original(...args);
    return [];
  };
  return {writer,seed,act,counters,enable:()=>{enabled=true},disable:()=>{enabled=false},
    state:()=>db.prepare('SELECT * FROM memory_jobs').all()};
}

for(const mode of ['ordinary','F208']){
  test(mode+' retry preserves the failed record before dispatch',async t=>{
    const f=fixture(t,mode);
    f.seed();
    const initial={...f.counters},before=f.state();
    const rejected=await f.act('retry').then(()=>null,error=>error);
    assert.deepEqual(f.state(),before);
    assert.deepEqual(f.counters,initial);
    assert.equal(rejected?.code,'memory_extraction_paused');
  });
  test(mode+' disabled extraction rejects run and retry with no side effects',async t=>{
    const f=fixture(t,mode),initial={...f.counters};
    const paused={status:403,code:'memory_extraction_paused'};
    await assert.rejects(f.act('run'),paused);
    assert.deepEqual(f.state(),[]);
    f.seed();
    const before=f.state();
    await assert.rejects(f.act('retry'),paused);
    await assert.rejects(f.writer.execute('a','job'),paused);
    new MemoryScheduler(f.writer).tick();
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(f.state(),before);
    assert.deepEqual(f.counters,initial);
    if(mode==='F208'){
      f.enable();
      await f.act('retry');
      assert.equal(f.state()[0].state,'done');
      assert.equal(f.state()[0].attempts,3);
      assert.equal(f.counters.extract,1);
    }
  });
  for(const action of ['save','approve','retry','schedule']){
    test(mode+' preserves non-extraction '+action,async t=>{
      const f=fixture(t,mode);
      if(action!=='save')f.seed(action==='approve'?'review':'failed',true);
      if(action==='schedule'){
        new MemoryScheduler(f.writer).tick();
        await new Promise(resolve=>setImmediate(resolve));
      }else await f.act(action);
      assert.equal(f.state()[0].state,'done');
      assert.equal(f.counters.hold,1);
      assert.equal(f.counters.extract+f.counters.model+f.counters.budget,0);
    });
  }
}
test('R3 isolated mock can retry an uncached failure',async t=>{
  const f=fixture(t,'R3');
  f.seed();
  await f.act('retry');
  assert.equal(f.state()[0].state,'done');
  assert.equal(f.counters.extract,1);
});

test('F208 rechecks revocation during manager acquisition without charging an attempt',async t=>{
  const f=fixture(t,'F208');
  f.seed();
  f.enable();
  const before=f.state(),initial={...f.counters};
  const run=f.writer.manager.run;
  f.writer.manager.run=(...args)=>{f.disable();return run(...args)};
  await assert.rejects(f.act('retry'),{status:403,code:'memory_extraction_paused'});
  assert.deepEqual(f.state(),before);
  assert.deepEqual(f.counters,{...initial,manager:initial.manager+1});
});

test('F208 scheduler leaves a paused job eligible on reactivation',async t=>{
  const f=fixture(t,'F208');
  f.seed();
  const scheduler=new MemoryScheduler(f.writer);
  const before=f.state(),initial={...f.counters};
  scheduler.tick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(f.state(),before);
  assert.deepEqual(f.counters,initial);
  f.enable();
  scheduler.tick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.state()[0].state,'done');
  assert.equal(f.state()[0].attempts,3);
  assert.equal(f.counters.extract,1);
});

test('PRIVATE cached automatic writes stop on revoke and explicit review remains available',async t=>{
  const f=fixture(t,'PRIVATE');
  f.seed('failed',true);
  const before=f.state();
  new MemoryScheduler(f.writer).tick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(f.state(),before);
  assert.equal(f.counters.hold,0);
  f.enable();
  f.writer.manager.run=async()=>{f.disable();throw Error('interrupted')};
  await assert.rejects(f.writer.execute('a','job'));
  assert.equal(f.counters.hold,0);
  const reviewed=fixture(t,'PRIVATE');
  reviewed.seed('review',true);
  await reviewed.act('approve');
  assert.equal(reviewed.counters.hold,1);
});
