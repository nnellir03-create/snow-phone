import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {memoryFixture} from './memory-15-fixture.mjs';
import {MemoryScheduler} from '../dist/memory/jobs.js';
import {sourceWindow} from '../dist/memory/source-window.js';
import {materials,materialRows} from '../dist/memory/catalog.js';

test('account creates no standalone stores or compatibility fields',async t=>{
  const f=memoryFixture(t,{account:true});
  const tables=f.db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(r=>r.name);
  for(const name of ['letters','schedule','clearance','versions','visible_sources','edges','catalog','materials','transfers','facts'])
    assert.ok(!tables.includes('memory_'+name),name);
  assert.ok(!f.db.prepare('pragma table_info(memory_runtime_registry)').all().some(c=>c.name==='archived'));
  assert.deepEqual((await f.action({action:'view',summary:true})).summary,{count:0});
});
test('unproven jobs cannot dispatch, consume slots, mutate or retry',async t=>{
  let calls=0;
  const f=memoryFixture(t,{account:true,extractor:{async extract(){calls++;return []}}}),{db}=f;
  f.configure({organize:true,read:true,write:true,retry:true});
  const ids=Array.from({length:5},(_,i)=>{
    const id=f.add('Synthetic cedar '+i,{hours:48,extra:{author:'user'}});
    f.add('Reply '+i,{hours:48,author:'char',turn:id,extra:{author:'char'}});
    return id;
  });
  db.exec('DELETE FROM memory_candidates');
  const insert=db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created,candidates) VALUES('A',?,?,?,?,?)");
  for(const mode of ['auto','selected','manual','sense','history'])for(const state of ['pending','failed','review']){
    const job=randomUUID();
    insert.run(job,mode,state,Date.now()-(state==='pending'&&mode!=='sense'?172800000:0),state==='review'?'[{"content":"OLD_BODY"}]':null);
    for(const id of ids)db.prepare("INSERT INTO memory_source_map VALUES('A',?,?,1)").run(job,id);
    if(mode==='selected')db.prepare("INSERT INTO memory_space_jobs VALUES('A',?,'private:A')").run(job);
    for(const action of ['approve','reject','retry','splitFailed'])await assert.rejects(f.action({action,job}),{code:'memory_legacy_unavailable'});
  }
  const before=db.prepare('SELECT * FROM memory_jobs').all();
  f.writer.prepareWrite();
  db.exec("INSERT OR REPLACE INTO memory_space_clock VALUES('private:A','A',0)");
  await new MemoryScheduler(f.writer).dispatch(f.writer.dueSpaces(()=>true),()=>true);
  assert.equal(calls,0);
  assert.deepEqual(db.prepare('SELECT * FROM memory_jobs').all(),before);
  assert.equal(db.prepare('SELECT count(*) n FROM memory_entities').get().n,0);
  const message=f.add('New independent evidence',{extra:{author:'user'}});
  const job=f.writer.enqueue('A',message);
  for(let n=0;n<110;n++)insert.run(randomUUID(),'auto','review',Date.now(),'[]');
  const view=await f.action({action:'view',section:'organizer'});
  assert.deepEqual(view.logs.map(r=>r.job),[job]);
  assert.equal((await f.action({action:'view',summary:true})).center.reviews,0);
});
test('versioned archive checks the entire observed selection and strips obsolete flags',async t=>{
  const f=memoryFixture(t,{account:true}),{db}=f,space='private:A';
  const request=randomUUID(),id='material-'+request;
  await f.action({action:'writeNote',title:'Cedar',content:'Cedar garden',category:1,folder:'Travel',tags:[],request});
  db.exec("UPDATE memory_entities SET value=json_set(value,'$.anchor',1,'$.pinned',1)");
  const item=(await f.action({action:'view',section:'library'})).items[0];
  assert.equal(Object.hasOwn(item,'localOnly'),false);
  const row=()=>JSON.parse(db.prepare('SELECT value FROM memory_entities').get().value);
  const prior=row(),batch={action:'archiveBatch',ids:[id],archived:true};
  for(const op of [{action:'archive',id,value:true},batch,{...batch,space,versions:[2]},{...batch,space:'wrong',versions:[1]}]){
    await assert.rejects(f.action(op),{code:'memory_stale'});
    assert.deepEqual(row(),prior);
  }
  await f.action({...batch,space,versions:[1]});
  assert.equal(row().archived,true);
  assert.ok(!('anchor' in row()||'pinned' in row()));
  await assert.rejects(f.action({...batch,archived:false,space,versions:[1]}),{code:'memory_stale'});
  await f.action({action:'archive',space,id,value:false,version:2});
  assert.equal(row().archived,false);
});

for(const legacyStore of [false,true])for(const binding of ['absent','bound','wrong','withdrawn','current']){
  test('mixed queue, history and summary isolate evidence '+legacyStore+' '+binding,async t=>{
    const calls=[],packets=[];
    const f=memoryFixture(t,{account:true,legacyStore,extractor:{
      async extract(messages,scope){scope.check();calls.push({messages,background:scope.background,related:scope.related});return []},
      async summarize(data,auth){auth.check();packets.push(data);return {
        sections:[{column:data.columns[0],text:'Oak',sources:[data.messages[0].id]}],events:[]}}
    }}),{db,writer:w}=f;
    f.configure({read:true,retrieve:true,organize:true,write:true,structure:true,review:false,
      stage:{enabled:true,care:true,columns:['Progress','Mood','Relationship','Promises']}});
    const pair=text=>{const turn=f.add(text,{hours:1,extra:{author:'user'}});
      const reply=f.add('Response '+text,{hours:1,turn,author:'char',extra:{author:'char'}});return [turn,reply]};
    const [id,reply]=pair('OldCedar'),job=randomUUID();
    db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('A',?,'auto','pending',1)").run(job);
    db.prepare("INSERT INTO memory_source_map VALUES('A',?,?,1)").run(job,id);
    if(binding!=='absent')db.prepare("INSERT INTO memory_space_jobs VALUES('A',?,?)").run(job,binding==='wrong'?'private:B':'private:A');
    if(['wrong','current','withdrawn'].includes(binding))db.prepare("INSERT INTO memory_job_origins VALUES('A',?,'auto',?)").run(job,JSON.stringify([[id,1]]));
    if(binding==='withdrawn')db.prepare('UPDATE messages SET deleted=1 WHERE id=?').run(id);
    const rows=sourceWindow(w,'A',{ids:[id,reply]});
    assert.equal(rows.length,2);
    if(binding==='current'){assert.ok(rows.every(r=>!r.reason));return}
    db.exec("DELETE FROM memory_candidates;INSERT INTO memory_space_clock VALUES('private:A','A',0)");
    f.add('Authorized background',{hours:1});
    for(let n=0;n<5;n++)pair('Fresh oak '+n);
    await new MemoryScheduler(w).dispatch(w.dueSpaces(()=>true),()=>true);
    assert.equal(calls.length,1);
    assert.match(JSON.stringify(calls[0].background),/Authorized background/);
    assert.doesNotMatch(JSON.stringify(calls),/OldCedar/);
    assert.ok(rows.every(r=>r.reason&&!r.text));
    const range={from:'2020-01-01',through:'2030-01-01',startOffset:0,endOffset:0};
    const preview=await f.action({action:'previewHistory',range});
    assert.ok(preview.excluded.restricted>=1);
    await f.action({action:'summarize'});
    assert.equal(packets.length,1);
    assert.match(JSON.stringify(packets),/Authorized background/);
    assert.doesNotMatch(JSON.stringify(packets),/OldCedar/);
  });
}
for(const legacyStore of [false,true])test('a bound historical receipt cannot replace a withdrawn quote '+legacyStore,async t=>{
  const f=memoryFixture(t,{account:true,legacyStore}),{db}=f;
  f.configure({read:true,retrieve:true,write:true,structure:true});
  const message=f.add('Cedar withdrawn quote');await f.action({action:'save',message});
  const {bucket}=db.prepare('SELECT bucket FROM memory_write_records').get(),other=f.add('Unrelated');
  db.exec("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('A','old','manual','done',1)");
  db.prepare("INSERT INTO memory_source_map VALUES('A','old',?,1)").run(other);
  db.prepare("INSERT INTO memory_write_records VALUES('A','old','old',?,?)").run(bucket,JSON.stringify([other]));
  db.exec("INSERT INTO memory_space_jobs VALUES('A','old','private:A')");
  const search=async()=> (await f.action({action:'search',query:'Cedar'})).items.length;
  assert.equal(await search(),1);
  db.prepare("UPDATE messages SET deleted=1 WHERE id=?").run(message);
  assert.equal(await search(),0);
  const inquiry=f.add('Find Cedar',{hours:0});
  const tool=f.service.openTools('owner',{...f.ref,message:inquiry},inquiry,randomUUID());
  const result=await tool.use({name:'recall_character_memory',arguments:{query:'Cedar'}},AbortSignal.timeout(3000));
  assert.doesNotMatch(JSON.stringify(result),/Cedar withdrawn quote/);
  assert.doesNotMatch(JSON.stringify(await f.action({action:'exportMemories'})),/Cedar withdrawn quote/);
  db.prepare("UPDATE messages SET revision=revision+1,payload=json_set(payload,'$.remembered',1) WHERE id=?").run(other);
  assert.equal(db.prepare("SELECT revision FROM memory_source_map WHERE job='old'").get().revision,1);
});
test('old rebuild same group cancellation isolation',async t=>{
 const f=memoryFixture(t,{account:true}),{db,writer:w}=f;f.configure({organize:true,read:true,retrieve:true,write:true});
 const msg=f.add('Cedar'),group=randomUUID(),space='private:A';
 for(const id of ['new','old']){
 db.prepare("insert into memory_jobs(role_id,id,mode,state,created) values('A',?,'history','ready',1)").run(id);
 db.prepare("insert into memory_source_map values('A',?,?,1)").run(id,msg);
 if(id==='new')w.bindJob('A',id);else db.prepare("insert into memory_space_jobs values('A',?,?)").run(id,space);
 db.prepare("insert into memory_rebuilds values('A',?,1,?)").run(id,JSON.stringify({space,group,initiator:'A',steps:[{job:id,refs:[{id:msg,revision:1}]}]}))}
 const old=()=>db.prepare("select plan from memory_rebuilds where id='old'").get().plan;const before=old();
 const list=await f.action({action:'historyProgress'});assert.equal(list.groups[0].sessions.length,1);
 await f.action({action:'cancelHistory',group,confirm:true});assert.equal(JSON.parse(db.prepare("SELECT plan FROM memory_rebuilds WHERE id='new'").get().plan).cancelled,true);assert.equal(old(),before);
});


for(const state of ['cancelled','pending'])test('unproven '+state+' source cannot re-enter through a surviving candidate',async t=>{
  const sent=[];
  const f=memoryFixture(t,{account:true,extractor:{async extract(messages,scope){sent.push({messages,background:scope.background});return []}}});
  const {db,writer:w}=f;
  f.configure({organize:true,read:true,write:true,retrieve:true});
  const pair=text=>{const turn=f.add(text,{hours:1,extra:{author:'user'}});
    f.add('Response '+text,{hours:1,turn,author:'char',extra:{author:'char'}});return turn};
  const id=pair('OldCedar');
  db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('A','old','manual',?,1)").run(state);
  db.prepare("INSERT INTO memory_source_map VALUES('A','old',?,1)").run(id);
  db.exec("INSERT INTO memory_space_jobs VALUES('A','old','private:A');INSERT INTO memory_space_clock VALUES('private:A','A',0)");
  for(let n=0;n<4;n++)pair('Oak '+n);
  const due=w.dueSpaces(()=>true);
  await new MemoryScheduler(w).dispatch(due,()=>true);
  assert.deepEqual(sent,[]);
  assert.equal(due.size,0);
  assert.ok(!w.candidatesFor('A',true).some(r=>r.id===id));
});
for(const append of [false,true])test('prior scope log markers append='+append,async t=>{
 const f=memoryFixture(t,{account:true}),{db}=f;
 f.configure({read:true,retrieve:true,structure:true,write:true});
 const msg=f.add('I would like a walk');
 for(const title of ['Cedar','Aspen'])await f.action({action:'writeNote',title,content:title+' walk',category:1,folder:'Trails',tags:[],request:randomUUID()});
 const rows=materialRows(materials(f.writer,'A'));const old={localOnly:false,id:rows[0].id,material:rows[0].material,title:'',text:'',category:1,anchor:false,pin:false,hidden:false,archived:false,origin:'written',readable:true};
 db.prepare("insert into memory_recall_logs values('A','attempt','turn',?,1,?,1)").run(msg,JSON.stringify([old]));
 const before=db.prepare('select * from memory_recall_logs').get();
 if(append)f.service.recordToolRead('A','turn','attempt',msg,[rows[1]],4);
 const view=await f.action({action:'view',section:'organizer'});
 const after=db.prepare('select * from memory_recall_logs').get();const flags=/"(pin|anchor|hidden|localOnly)":/;

 assert.doesNotMatch(JSON.stringify(view.logs),flags);
 if(append){
   assert.doesNotMatch(after.injected,flags);
   assert.deepEqual(JSON.parse(after.injected).map(e=>e.id),rows.map(e=>e.id));
   assert.equal(after.tokens,before.tokens+4);
   assert.equal(after.created,before.created);
 }else assert.deepEqual(after,before);
});

for(const prior of [false,true])test('a different proven save cannot attest a quote by bucket alone, prior='+prior,async t=>{
  const f=memoryFixture(t,{account:true}),{db}=f;
  f.configure({read:true,retrieve:true,write:true,structure:true});
  const text='Cedar revoked source',message=f.add(text),other=f.add('Unrelated source');
  await f.action({action:'save',message});
  const {bucket}=db.prepare('SELECT bucket FROM memory_write_records').get();
  if(prior)db.prepare("UPDATE memory_entities SET value=json_remove(value,'$.quoteJob') WHERE id=?").run(bucket);
  await f.action({action:'save',message:other});
  const {job}=db.prepare('SELECT job FROM memory_source_map WHERE message=?').get(other);
  db.prepare('UPDATE memory_write_records SET bucket=? WHERE job=?').run(bucket,job);
  assert.equal((await f.action({action:'search',query:'Cedar'})).items.length,1);
  db.prepare('UPDATE messages SET deleted=1 WHERE id=?').run(message);
  assert.equal((await f.action({action:'search',query:'Cedar'})).items.length,0);
  assert.doesNotMatch(JSON.stringify(await f.action({action:'exportMemories'})),/Cedar revoked source/);
  db.prepare("UPDATE messages SET payload=json_set(payload,'$.remembered',1),revision=revision+1 WHERE id=?").run(other);
  assert.equal(db.prepare('SELECT revision FROM memory_source_map WHERE job=?').get(job).revision,1);
});

for(const variant of ['noOrigin','noBinding','differentFingerprint','missingPointers','intact','independent']){
  test('quote identity is independent of text and remaining receipts: '+variant,async t=>{
    const f=memoryFixture(t,{account:true,legacyStore:true}),{db}=f;
    f.configure({read:true,retrieve:true,write:true,structure:true});
    const text='Cedar coincidence',first=f.add(text),second=f.add(text);
    const save=async message=>{
      await f.action({action:'save',message});
      return db.prepare(`SELECT r.job,r.bucket FROM memory_write_records r JOIN memory_source_map s
        ON s.role_id=r.role_id AND s.job=r.job WHERE s.message=?`).get(message);
    };
    const original=await save(first);
    const search=async()=> (await f.action({action:'search',query:'Cedar'})).items;
    const library=async()=> (await f.action({action:'view',section:'library'})).items;
    const byJob=()=>db.prepare("SELECT revision FROM memory_source_map WHERE job=?").get(original.job).revision;
    if(variant!=='intact')db.prepare("UPDATE memory_entities SET value=json_remove(value,'$.quoteJob') WHERE id=?").run(original.bucket);
    if(['intact','missingPointers'].includes(variant))
      db.prepare("UPDATE memory_job_origins SET source_versions=json_remove(source_versions,'$[0][2]') WHERE job=?").run(original.job);
    if(variant==='missingPointers'){
      assert.deepEqual(await search(),[]);
      assert.deepEqual(await library(),[]);
      db.prepare("UPDATE messages SET payload=json_set(payload,'$.remembered',1),revision=revision+1 WHERE id=?").run(first);
      assert.equal(byJob(),1);
    }else{
      assert.deepEqual((await search()).map(r=>r.id),[original.bucket]);
      const other=await save(second);
      assert.notEqual(other.bucket,original.bucket);
      if(variant!=='independent'){
        db.prepare('UPDATE memory_write_records SET bucket=? WHERE job=?').run(original.bucket,other.job);
        if(variant==='noOrigin')db.prepare('DELETE FROM memory_job_origins WHERE job=?').run(original.job);
        if(variant==='noBinding')db.prepare('DELETE FROM memory_space_jobs WHERE job=?').run(original.job);
        if(variant==='differentFingerprint')db.prepare("UPDATE memory_write_records SET fingerprint='old' WHERE job=?").run(original.job);
      }
      db.prepare('UPDATE messages SET deleted=1 WHERE id=?').run(first);
      if(variant==='independent'){
        assert.deepEqual((await search()).map(r=>r.id),[other.bucket]);
        const [row]=await library();
        assert.equal(row.id,other.bucket);
        assert.deepEqual(row.sourceIds,[second]);
        return;
      }
    }
    const inquiry=f.add('Find Cedar',{hours:0});
    const tool=f.service.openTools('owner',{...f.ref,message:inquiry},inquiry,randomUUID());
    const result=await tool.use({name:'recall_character_memory',arguments:{query:'Cedar'}},AbortSignal.timeout(3000));
    assert.doesNotMatch(JSON.stringify([await search(),await library(),await f.action({action:'exportMemories'}),result]),/Cedar coincidence/);
    assert.equal((await f.action({action:'view',summary:true})).summary.count,0);
    assert.equal(db.prepare('SELECT count(*) n FROM memory_live_receipts WHERE bucket=? AND job<>?').get(original.bucket,original.job).n,0);
  });
}
for(const state of ['pending','cancelled','failed','review','done']){
  test('no pending count for an unproven manual turn before or after preparation: '+state,async t=>{
    const f=memoryFixture(t,{account:true}),{db,writer}=f;
    f.configure({read:true,retrieve:true,write:true,structure:true,organize:true});
    const message=f.add('Prior turn',{hours:1,extra:{author:'user'}});
    f.add('Reply',{author:'char',turn:message,hours:1,extra:{author:'char'}});
    db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('A','old','manual',?,1)").run(state);
    db.prepare("INSERT INTO memory_source_map VALUES('A','old',?,1)").run(message);
    db.exec("INSERT INTO memory_space_jobs VALUES('A','old','private:A')");
    const counts=async()=>{
      const {pending,queued,spaceQueued,selectable}=await f.action({action:'view',section:'organizer'});
      return [pending,queued,spaceQueued,selectable.length];
    };
    assert.deepEqual(await counts(),[0,0,0,0]);
    writer.prepareWrite();
    assert.deepEqual(await counts(),[0,0,0,0]);
    assert.equal(db.prepare("SELECT state FROM memory_jobs WHERE id='old'").get().state,state);
    f.add('Current user evidence',{hours:1,extra:{author:'user'}});
    assert.equal((await counts())[0],1);
  });
}

test('partial and foreign receipts do not consume account organizer slots',async t=>{
  const f=memoryFixture(t,{account:true}),{db}=f;
  f.configure({read:true,retrieve:true,structure:true,write:true});
  const msg=f.add('Read Cedar');
  await f.action({action:'writeNote',title:'Cedar',content:'Cedar walk',category:1,folder:'Trails',tags:[],request:randomUUID()});
  const rows=materialRows(materials(f.writer,'A'));
  f.service.recordToolRead('A','turn','current',msg,rows,4);
  const logs=async()=> (await f.action({action:'view',section:'organizer'})).logs.filter(r=>r.type==='recall');
  const prior=await logs();
  assert.equal(prior.length,1);
  assert.equal(prior[0].injected[0].id,rows[0].id);
  const insert=db.prepare("INSERT INTO memory_recall_logs VALUES('A',?,'turn',?,?,?,1)");
  const valid=JSON.parse(db.prepare('SELECT injected FROM memory_recall_logs').get().injected)[0];
  for(let n=0;n<120;n++){
    const bad=[{material:{space:'private:A',id:'prior'}},{id:'prior',material:{id:'prior',space:'private:A'},text:'LEGACY'},
      {...valid,material:{...valid.material,space:'private:B'}},{...valid,material:{...valid.material,version:'1'}},
      {...valid,material:{...valid.material,start:'bad'}}];
    insert.run(randomUUID(),msg,Date.now()+10000+n,JSON.stringify([bad[n%bad.length]]));
  }
  assert.deepEqual(await logs(),prior);
  assert.equal(db.prepare('SELECT count(*) n FROM memory_recall_logs').get().n,121);
});

test('recall page revalidates current permissions, exact versions and withdrawn quotes',async t=>{
  const f=memoryFixture(t,{account:true}),{db}=f;
  f.configure({read:true,retrieve:true,structure:true,write:true});
  const first=f.add('Cedar park'),second=f.add('Oak valley'),query=f.add('Check trees');
  for(const message of [first,second])await f.action({action:'save',message});
  const rows=materialRows(materials(f.writer,'A'));
  const cedar=rows.find(r=>r.content==='Cedar park'),oak=rows.find(r=>r.content==='Oak valley');
  f.service.recordToolRead('A','turn','seen',query,[cedar,oak],6);
  const before=db.prepare('SELECT * FROM memory_recall_logs').get();
  const refs=async()=> (await f.action({action:'view',section:'organizer'})).logs.filter(r=>r.type==='recall').map(r=>r.injected.map(i=>i.id));
  assert.deepEqual(await refs(),[[cedar.id,oak.id]]);
  f.configure({read:false});
  assert.deepEqual(await refs(),[]);
  f.configure({read:true,retrieve:true});
  db.prepare('UPDATE messages SET deleted=1 WHERE id=?').run(first);
  assert.deepEqual(await refs(),[[oak.id]]);
  db.prepare("UPDATE memory_entities SET value=json_set(value,'$.version',2) WHERE id=?").run(oak.id);
  assert.deepEqual(await refs(),[]);
  assert.deepEqual(db.prepare('SELECT * FROM memory_recall_logs').get(),before);
});

for(const order of ['before','after'])for(const claim of ['binding','plan','both']){
  test('a current note owns its ID despite an old history '+claim+' '+order+' save',async t=>{
    const f=memoryFixture(t,{account:true,legacyStore:true}),{db}=f;
    f.configure({read:true,retrieve:true,write:true,structure:true});
    const text='Cedar current note',message=f.add(text),job=randomUUID(),request=randomUUID(),id='material-'+request;
    const op={action:'writeNote',request,title:'Current cedar',content:text,category:1,folder:'Trail',tags:[]};
    const insert=()=>{
      db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('A',?,'history','done',1)").run(job);
      db.prepare("INSERT INTO memory_source_map VALUES('A',?,?,1)").run(job,message);
      db.prepare("INSERT INTO memory_write_records VALUES('A',?,'old',?,?)").run(job,id,JSON.stringify([message]));
      if(claim!=='plan')db.prepare("INSERT INTO memory_space_jobs VALUES('A',?,'private:A')").run(job);
      if(claim!=='binding')db.prepare("INSERT INTO memory_rebuilds VALUES('A',?,1,?)").run(randomUUID(),
        JSON.stringify({space:'private:A',steps:[{job,refs:[{id:message,revision:1}]}]}));
    };
    if(order==='before')insert();
    await f.action(op);
    if(order==='after')insert();
    const before=db.prepare('SELECT * FROM memory_entities WHERE id=?').get(id);
    const check=async()=>{
      const items=(await f.action({action:'view',section:'library'})).items;
      assert.deepEqual(items.map(i=>[i.id,i.sourceIds]),[[id,[]]]);
      assert.deepEqual((await f.action({action:'search',query:'Cedar'})).items.map(i=>i.id),[id]);
      assert.match(JSON.stringify(await f.action({action:'exportMemories'})),/Cedar current note/);
      await f.action(op);
      assert.deepEqual(db.prepare('SELECT * FROM memory_entities WHERE id=?').get(id),before);
    };
    await check();
    db.prepare('UPDATE messages SET deleted=1 WHERE id=?').run(message);
    await check();
    await assert.rejects(f.action({...op,content:'different'}),{code:'memory_stale'});
    assert.equal(db.prepare('SELECT count(*) n FROM memory_entities').get().n,1);
  });
}
for(const target of ['note','quote','older-note','ambiguous','original']){
  test('history undo only archives its verified output: '+target,async t=>{
    const f=memoryFixture(t,{account:true,legacyStore:true}),{db}=f;
    f.configure({read:true,retrieve:true,structure:true,advancedQueries:true,write:true,organize:true,review:false});
    const range={from:'2026-02-01',through:'2026-02-01',startOffset:0,endOffset:0};
    const text='Cedar current note',source=f.add(text,{extra:{author:'user',createdAt:Date.parse('2026-02-01T08:00:00Z')}});
    f.writer.extractor.extract=async([m])=>[{title:'Historical Cedar',domain:'preference',importance:6,content:text,sources:[m.id]}];
    const {preview}=await f.action({action:'previewHistory',range});
    const start=await f.action({action:'startHistory',range,preview,confirm:true});
    const job=start.logs.find(l=>l.type==='review').job;
    const original=(await f.action({action:'approve',job})).items[0].id;
    const other=f.add(text);
    if(target==='quote')await f.action({action:'save',message:other});
    else await f.action({action:'writeNote',title:'Current Cedar',content:text,category:1,folder:'Trail',tags:[],request:randomUUID()});
    const id=db.prepare('SELECT id FROM memory_entities WHERE id<>?').get(original).id;
    if(target==='ambiguous')db.prepare("UPDATE memory_rebuilds SET plan=json_remove(plan,'$.steps[0].outputs')").run();
    if(target==='older-note'||target==='ambiguous')db.prepare("UPDATE memory_entities SET value=json_remove(value,'$.noteRequest') WHERE id=?").run(id);
    const load=()=>db.prepare('SELECT * FROM memory_entities WHERE id=?').get(id);
    const before=load();
    if(target!=='original')db.prepare('UPDATE memory_write_records SET bucket=? WHERE job=?').run(id,job);
    const item=async()=> (await f.action({action:'view',section:'library'})).items.find(i=>i.id===id);
    if(target==='ambiguous'){
      // Neither side identifies the output. Preserve the row without
      // attributing private sources or granting destructive ownership.
      await f.action({action:'undoHistory',batch:start.rebuilds[0].id,confirm:true});
      assert.deepEqual(load(),before);
      assert.equal(await item(),undefined);
      return;
    }
    assert.deepEqual((await item())?.sourceIds,target==='quote'?[other]:[]);
    db.prepare("UPDATE messages SET revision=revision+1,payload=json_set(payload,'$.remembered',1) WHERE id=?").run(source);
    assert.equal(db.prepare("SELECT revision FROM memory_source_map WHERE job=?").get(job).revision,target==='original'?2:1);
    await f.action({action:'undoHistory',batch:start.rebuilds[0].id,confirm:true});
    assert.deepEqual(load(),before);
    assert.equal((await item()).archived,false);
    assert.equal((await f.action({action:'exportMemories'})).memories.length,1);
    db.prepare('UPDATE messages SET deleted=1 WHERE id=?').run(source);
    assert.deepEqual((await f.action({action:'search',query:'Cedar'})).items.map(i=>i.id),[id]);
  });
}
