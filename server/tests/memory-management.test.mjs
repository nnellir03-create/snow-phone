import assert from 'node:assert/strict';
import {test} from 'node:test';
import {OBAdapter} from '../dist/memory/ob.js';
import {saveMaterial} from '../dist/memory/catalog.js';
import {memoryFixture} from './memory-15-fixture.mjs';

// Exercise the real adapter's lookup and result parsing without a vault or subprocess.
function management(t){
  const f=memoryFixture(t);
  const scans=[];
  const ob=Object.assign(Object.create(OBAdapter.prototype),{
    async list(check){
      check?.();
      scans.push('list');
      return structuredClone(f.records.A);
    },
    async anchor(id,value){
      scans.push('write');
      f.records.A.find(r=>r.id===id).anchor=value;
    }
  });
  f.writer.manager.run=async(role,job,run)=>{
    assert.equal(role,'A');
    return run(ob);
  };
  return {...f,ob,scans};
}

test('Owner search shares one scan with labels and retains hidden and archived label matches in order',async t=>{
  const {remember,action,ob,scans}=management(t);
  remember('first',{id:'a'});
  remember('second',{id:'b'});
  remember('hidden',{id:'c',hidden:true});
  remember('archived',{id:'d',archived:true});
  remember('hidden without label',{id:'e',hidden:true});
  await action({action:'label',ids:['a','c','d'],folder:'Garden'});
  scans.length=0;
  ob.call=async()=>'=== ombre:result-ids ===\n```json\n{"bucket_ids":["b","a","c","e"]}\n```';
  const search=()=>action({action:'search',query:'garden'});
  const result=await search();
  assert.deepEqual(result.items.map(r=>[r.id,r.readable]),[['b',true],['a',true],['c',false],['d',false]]);
  assert.deepEqual(scans,['list']);
  ob.call=async()=>'No results';
  assert.deepEqual((await search()).items.map(r=>r.id),['a','c','d']);
  assert.deepEqual(scans,['list','list']);
});

test('Owner lookup uses the fast safe reader once for hits and skips the vault for unrelated labels',async t=>{
  const {remember,action,ob,scans}=management(t);
  const row=remember('原文 🌿',{id:'a'});
  await action({action:'label',ids:['a'],folder:'Garden'});
  scans.length=0;
  ob.call=async()=>'No results';
  assert.deepEqual((await action({action:'search',query:'tea'})).items,[]);
  ob.call=async()=>'=== ombre:result-ids ===\n```json\n{"bucket_ids":[]}\n```';
  assert.deepEqual((await action({action:'search',query:'tea'})).items,[]);
  assert.deepEqual(scans,[]);
  delete ob.list;
  ob.health=async()=>{};
  ob.readSnapshot=async fast=>{scans.push(fast);return [structuredClone(row)]};
  ob.call=async()=>'=== ombre:result-ids ===\n```json\n{"bucket_ids":["a"]}\n```';
  assert.deepEqual((await action({action:'search',query:'garden'})).items.map(r=>r.text),['原文 🌿']);
  ob.call=async()=>'No results';
  assert.deepEqual((await action({action:'search',query:'garden'})).items.map(r=>r.text),['原文 🌿']);
  assert.deepEqual(scans,[true,true]);
});

test('Owner search rechecks retrieval permission after a late OB response',async t=>{
  const {remember,action,ob,configure}=management(t);
  const tea=remember('tea');
  ob.search=async()=>{configure({retrieve:false});return [tea]};
  await assert.rejects(action({action:'search',query:'tea'}),{code:'memory_search_disabled'});
});

for(const op of [{action:'search',query:'tea'},{action:'network'},{action:'breath',query:'tea'}])
  test('Owner retrieval rechecks permissions when the role queue releases · '+op.action,async t=>{
    const {remember,action,ob,configure,writer}=management(t);
    const tea=remember('tea');
    ob.search=async()=>[tea];
    ob.native=async()=>op.action==='network'?{mode:'concept',nodes:[],edges:[]}:
      {threshold:0,total_candidates:1,passed_count:0,results:[]};
    const run=writer.manager.run;
    writer.manager.run=async(...args)=>{
      const result=await run(...args);
      configure({retrieve:false});
      return result;
    };
    await assert.rejects(action(op),{code:'memory_search_disabled'});
  });

test('Owner search verifies only hits and matching labels, including stale evidence',async t=>{
  const {remember,action,ob,writer}=management(t);
  for(let i=0;i<100;i++)remember('other',{id:'extra-'+i});
  remember('first',{id:'a'});
  remember('second',{id:'b'});
  const stale=remember('third',{id:'c'});
  await action({action:'label',ids:['a','b','c'],folder:'Garden'});
  stale.content='edited outside this request';
  const checked=new Set(),verify=writer.confirmedDecisions.bind(writer);
  writer.confirmedDecisions=(role,rows)=>{
    for(const row of rows)checked.add(row.id);
    return verify(role,rows);
  };
  ob.call=async()=>'=== ombre:result-ids ===\n```json\n{"bucket_ids":["b","c"]}\n```';
  assert.deepEqual((await action({action:'search',query:'gArDen'})).items.map(row=>row.id),['b','a']);
  assert.deepEqual([...checked].sort(),['a','b','c']);
});

test('A reviewed alias is checked against its original record on the graph and simulation paths',async t=>{
  const {remember,action,ob,db,writer}=management(t);
  const row=remember('private',{id:'alias',domain:'ghost_self'});
  writer.recordDecision('A',row,'local');
  const {space}=db.prepare("SELECT space FROM memory_runtime_registry WHERE role_id='A'").get();
  writer.config.accountRecall=()=>({role:'A',space,digests:new Map([[row.id,writer.digest('A',row)]])});
  ob.native=async({action,ids})=>{
    assert.deepEqual(ids,[row.id]);
    return action==='network'?{mode:'concept',nodes:[],edges:[]}:{threshold:0,total_candidates:1,passed_count:0,results:[]};
  };
  for(const op of [{action:'network'},{action:'breath',query:'tea'}])
    assert.deepEqual((await action({...op,includeItems:true})).items,[{id:row.id,title:row.title}]);
});

test('Anchor quota uses the lookup scan and a separate scan confirms the write',async t=>{
  const {remember,action,ob,scans}=management(t);
  for(let i=0;i<24;i++)remember('anchor '+i,{anchor:true,archived:i===0});
  const {id}=remember('new');
  const op={action:'anchor',id,value:true};
  assert.equal((await action(op)).items.at(-1).anchor,true);
  assert.deepEqual(scans,['list','write','list']);
  scans.length=0;
  await assert.rejects(action({...op,id:remember('over quota').id}),{code:'memory_anchor_limit'});
  assert.deepEqual(scans,['list']);
  ob.anchor=async()=>{};
  await assert.rejects(action({...op,value:false}),{code:'memory_change_unconfirmed'});
});

test('Management groups current sources per record without repeating joins for every item',async t=>{
  const {add,remember,db,action}=memoryFixture(t);
  for(const id of ['z','a','b','old','shared'])add(id,{id});
  remember('first',{id:'first',domain:'fact',sources:['z','a']});
  remember('second',{id:'second',domain:'fact',sources:['shared','a']});
  remember('gone',{id:'gone',sources:['old']});
  remember('empty',{id:'empty'});
  remember('other role',{role:'B',id:'first',sources:[add('other',{role:'B'})]});
  for(let i=0;i<20;i++)remember('fact '+i,{domain:'fact',sources:[add('message '+i)]});
  db.exec(`CREATE TABLE account_message_origins(role_id TEXT,message_id TEXT,attempt_id TEXT);
    INSERT INTO account_message_origins VALUES('A','shared',NULL),('B','a',NULL);
    UPDATE messages SET revision=2 WHERE id='old';
    UPDATE memory_jobs SET created=1 WHERE role_id='A' AND id='first';
    INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('A','extra','auto','done',2);
    INSERT INTO memory_write_records VALUES('A','extra','extra','first','["b","a"]');
    INSERT INTO memory_source_map VALUES('A','extra','b',1),('A','extra','a',1),('A','extra','shared',1)`);
  const prepare=db.prepare.bind(db);
  let joins=0;
  t.mock.method(db,'prepare',sql=>{
    const statement=prepare(sql);
    if(/FROM memory_live_receipts r\s+(?:CROSS )?JOIN memory_source_map/i.test(sql)){
      for(const method of ['get','all']){
        const execute=statement[method].bind(statement);
        statement[method]=(...args)=>{joins++;return execute(...args)};
      }
    }
    return statement;
  });
  const {items,facts,profile}=await action({action:'view'});
  assert.deepEqual(items.slice(0,4).map(i=>[i.id,i.origin,i.sourceIds,i.readable]),[
    ['first','chat',['a','b','z'],true],['second','promoted',['a','shared'],true],
    ['gone','other',[],false],['empty','other',[],true]
  ]);
  assert.equal(items[0].autoOrganizedAt,2);
  assert.deepEqual(facts.records.slice(0,3).map(r=>[r.bucket,r.evidence,r.direct]),[
    ['first',3,3],['second',2,2],['empty',0,0]
  ]);
  assert.deepEqual(profile[0],{id:'first',locked:false,sources:['a','b','z']});
  assert.equal(profile.length,21);
  assert.ok(joins<=3,`Expected at most one source join per view, facts and profile, got ${joins}`);
});

const summary={action:'view',summary:true};

test('Section views project only the requested management data and preserve the complete view',async t=>{
  const {action,add,remember}=memoryFixture(t);
  remember('  原文 🌙  ',{domain:'fact',sources:[add('Current text')]});
  remember('hidden',{hidden:true});
  const full=await action({action:'view'});
  const section=name=>action({action:'view',section:name});
  const list=await section('library');
  assert.deepEqual(list.items,full.items);
  assert.deepEqual(list.factIds,full.facts.records.map(r=>r.bucket));
  for(const key of ['logs','stage','facts','profile','transfers','rebuilds'])assert.equal(key in list,false);
  const settings=await section('settings');
  assert.deepEqual(settings.settings,full.settings);
  assert.equal('items' in settings,false);
  const timeline=await section('timeline');
  assert.deepEqual(timeline.facts,full.facts);
  assert.equal('logs' in timeline,false);
  const organizer=await section('organizer');
  assert.deepEqual(organizer.logs,full.logs);
  assert.equal(organizer.pending,full.pending);
  assert.equal('profile' in organizer,false);
  const manage=await section('manage');
  assert.deepEqual(manage.profile,full.profile);
  assert.equal('logs' in manage,false);
  assert.deepEqual(await action({action:'view'}),full);
});

test('Network reuses the authorized title scan and rejects stale evidence before release',async t=>{
  const {ob,remember,action,scans,db,add}=management(t);
  const id=add('source');
  remember('private body',{id:'a',title:'Only title',sources:[id]});
  remember('hidden',{hidden:true});
  const graph={mode:'concept',nodes:[{id:'node',kind:'tag',label:'topic',freq:1,buckets:['a'],anchor:false}],edges:[]};
  ob.native=async()=>graph;
  const request={action:'network',includeItems:true};
  assert.deepEqual(await action(request),{...graph,items:[{id:'a',title:'Only title'}]});
  assert.deepEqual(scans,['list']);
  ob.native=async()=>{
    db.prepare('UPDATE messages SET revision=revision+1 WHERE id=?').run(id);
    return graph;
  };
  await assert.rejects(action(request),{code:'memory_stale'});
});

test('A home scan batches ownership checks and validates each duplicate against the current digest',async t=>{
  const {db,records,remember,action,writer}=memoryFixture(t);
  for(let i=0;i<80;i++)remember('native '+i,{id:'n'+i,anchor:i===0});
  for(let i=0;i<80;i++)writer.recordDecision('A',remember('legacy '+i),'local');
  records.A.push({...records.A[0],content:'other version'});
  const query=t.mock.method(db,'prepare');
  assert.deepEqual((await action(summary)).summary,{count:160,anchors:1});
  const calls=query.mock.callCount();
  query.mock.restore();
  assert.ok(calls<40,`Expected bounded SQL preparation, saw ${calls}`);
  db.exec("DELETE FROM memory_write_records WHERE role_id='A' AND bucket='n0'");
  assert.deepEqual((await action(summary)).summary,{count:159,anchors:0});
  db.exec("UPDATE memory_runtime_registry SET space='other' WHERE role_id='A'");
  assert.deepEqual((await action(summary)).summary,{count:0,anchors:0});
});

test('Home batches reviewed account aliases and rechecks replacement grants and digests',async t=>{
  const {db,writer,action,remember}=memoryFixture(t);
  const {space}=db.prepare("SELECT space FROM memory_runtime_registry WHERE role_id='A'").get();
  const digests=new Map();
  for(let i=0;i<100;i++){
    const row=remember('item '+i,{id:'alias'+i,domain:'ghost_self',anchor:i===1});
    writer.recordDecision('A',row,'local');
    digests.set(row.id,writer.digest('A',row));
  }
  writer.config.accountRecall=()=>({role:'A',space,digests});
  const prepare=db.prepare.bind(db);
  let calls=0;
  t.mock.method(db,'prepare',sql=>{
    const statement=prepare(sql);
    if(sql.includes('memory_clearance'))for(const method of ['get','all']){
      const run=statement[method].bind(statement);
      statement[method]=(...args)=>{calls++;return run(...args)};
    }
    return statement;
  });
  assert.deepEqual((await action(summary)).summary,{count:100,anchors:1});
  assert.ok(calls<8,`Queried clearance ${calls} times for one account scan`);
  digests.set('alias1',digests.get('alias2'));
  assert.deepEqual((await action(summary)).summary,{count:99,anchors:0});
  writer.config.accountRecall=()=>undefined;
  assert.deepEqual((await action(summary)).summary,{count:0,anchors:0});
});

test('Profile checks seek each message directly and keep the whole turn for withdrawal checks',async t=>{
  const {add,db,remember,action}=memoryFixture(t);
  for(let i=0;i<50;i++){
    const source=add('preference '+i,{turn:'turn'+i});
    remember('memory '+i,{id:'p'+i,sources:[source],domain:'preference'});
  }
  add('withdrawn',{turn:'turn5',extra:{revoked:true}});
  const prepare=db.prepare.bind(db),plan=[];
  t.mock.method(db,'prepare',sql=>{
    const statement=prepare(sql);
    if(sql.includes('WITH scope AS')){
      const all=statement.all.bind(statement);
      statement.all=(...args)=>{
        plan.push(...prepare('EXPLAIN QUERY PLAN '+sql).all(...args).map(row=>row.detail));
        return all(...args);
      };
    }
    return statement;
  });
  const {profile}=await action({action:'view',section:'manage'});
  assert.equal(profile.length,49);
  assert.ok(profile.every(item=>item.id!=='p5'));
  assert.equal(plan.filter(step=>step.includes('memory_message_source (role_id=? AND message=?)')).length,2);
});

for(const section of ['library','manage',undefined])test('one evidence scan per snapshot · '+(section??'full'),async t=>{
  const {remember,action,db,add}=memoryFixture(t);
  for(const id of ['a','b','c'])remember(id,{id,domain:'fact',sources:[add('source '+id,{id})]});
  const view=async()=>{
    const prepares=t.mock.method(db,'prepare');
    const result=await action({action:'view',section});
    const scans=prepares.mock.calls.filter(call=>call.arguments[0].includes('JOIN json_each(r.sources) origin'));
    prepares.mock.restore();
    assert.equal(scans.length,1);
    return result;
  };
  const first=await view();
  assert.deepEqual(first.items.map(i=>i.readable),[true,true,true]);
  db.exec("UPDATE messages SET revision=2 WHERE id='b'");
  const next=await view();
  assert.deepEqual(next.items.map(i=>i.readable),[true,false,true]);
  assert.deepEqual(next.factIds??next.facts.records.map(r=>r.bucket),['a','c']);
  if(section!=='library')assert.deepEqual(next.profile.map(r=>r.id),['a','c']);
});

test('Library evidence lookups are bounded and never reuse permissions or source versions',async t=>{
  const {remember,action,db,add,configure}=memoryFixture(t);
  for(let i=0;i<100;i++)remember('item '+i,{id:'r'+i,sources:[add('source '+i,{id:'s'+i})]});
  const list=()=>action({action:'view',section:'library'});
  const queries=t.mock.method(db,'prepare');
  const result=await list();
  const calls=queries.mock.callCount();
  queries.mock.restore();
  assert.equal(result.factIds.length,100);
  assert.ok(calls<60,`Prepared ${calls} statements for one list`);
  db.exec("UPDATE messages SET revision=2 WHERE id='s5'; DELETE FROM memory_source_map WHERE message='s2'");
  const changed=await list();
  assert.equal(changed.factIds.length,98);
  assert.deepEqual(changed.items.filter(i=>!i.readable).map(i=>i.id),['r2','r5']);
  db.exec('UPDATE messages SET revision=3');
  const stale=t.mock.method(db,'prepare');
  const withdrawn=await list();
  const staleCalls=stale.mock.callCount();
  stale.mock.restore();
  assert.ok(withdrawn.items.every(i=>!i.readable&&i.unavailableReason==='evidence'));
  assert.ok(staleCalls<60,`Prepared ${staleCalls} statements for withdrawn evidence`);
  configure({read:false});
  const disabled=await list();
  assert.deepEqual(disabled.factIds,[]);
  assert.ok(disabled.items.every(i=>!i.readable));
});

test('Home counts match the owner list across permissions, inactive sources and local materials',async t=>{
  const {writer,remember,action,add,db,configure}=memoryFixture(t);
  assert.deepEqual((await action(summary)).summary,{count:0,anchors:0});
  const source=add('old text');
  remember('withdrawn source',{sources:[source]});
  db.prepare("UPDATE messages SET revision=2 WHERE id=?").run(source);
  remember('hidden',{hidden:true,anchor:true});
  remember('archived',{archived:true,anchor:true});
  remember('another role',{role:'B',anchor:true});
  const legacy=remember('legacy',{anchor:true});
  writer.recordDecision('A',legacy,'local');
  remember('changed',{anchor:true}).content='digest mismatch';
  remember('no receipt',{id:'orphan',anchor:true});
  db.exec("DELETE FROM memory_write_records WHERE bucket='orphan'");
  for(const [id,kind,authorized,archived] of [
    ['note','written',true,false],['retired','written',true,true],['file','document',true,false],
    ['pending','imported',false,false],['active','imported',true,false]
  ])saveMaterial(writer,'A',{id:'material-'+id,kind,authorized,archived,title:id,content:id,
    domain:'fact',created:1,updated:1,version:1,importance:5});
  for(const flags of [{read:true,retrieve:true},{read:false},{read:true,retrieve:false}]){
    configure(flags);
    const active=(await action({action:'view'})).items.filter(i=>!i.archived&&!i.pendingImport);
    assert.equal(active.length,5);
    assert.deepEqual((await action(summary)).summary,{count:active.length,anchors:active.filter(i=>i.anchor).length});
  }
});

test('Home performs the original evidence maintenance without building management details',async t=>{
  const {db,remember,action,configure,scans}=management(t);
  configure({stage:{enabled:true,columns:['Progress'],care:false}});
  for(let i=0;i<100;i++)remember('record '+i,{id:'r'+i});
  remember('hidden',{hidden:true});
  db.exec(`DELETE FROM memory_visible_sources WHERE role_id='A' AND bucket='r0';
    INSERT INTO memory_jobs(role_id,id,mode,state,created,candidates) VALUES('A','expired','sense','review',1,'[]');
    INSERT INTO memory_stages VALUES('A','{"active":{"columns":["Old"]},"cursor":{},"failed":1}')`);
  const queries=t.mock.method(db,'prepare');
  const result=await action(summary);
  const sql=queries.mock.calls.map(c=>c.arguments[0]).join('\n');
  queries.mock.restore();
  assert.deepEqual(scans,['list']);
  assert.equal(db.prepare("SELECT count(*) n FROM memory_visible_sources WHERE role_id='A'").get().n,100);
  assert.equal(db.prepare("SELECT state FROM memory_jobs WHERE id='expired'").get().state,'cancelled');
  assert.deepEqual(JSON.parse(db.prepare("SELECT value FROM memory_stages WHERE role_id='A'").get().value),{rebuild:true});
  assert.doesNotMatch(sql,/memory_(?:recall_logs|live_receipts|catalog|facts|versions|rebuilds|transfers)\b/);
  assert.deepEqual(result,{online:true,summary:{count:101,anchors:0}});
});

test('A role switch during the home scan rejects the old response before registering sources',async t=>{
  const {service,ref,ob,remember,db,action}=management(t);
  remember('one');
  db.exec("DELETE FROM memory_visible_sources WHERE role_id='A'");
  const list=ob.list;
  ob.list=async()=>{
    const rows=await list();
    service.bind('owner',ref.channel,'B',Date.now()+60000,2);
    return rows;
  };
  await assert.rejects(action(summary),{code:'memory_forbidden'});
  assert.equal(db.prepare("SELECT count(*) n FROM memory_visible_sources WHERE role_id='A'").get().n,0);
});
for(const op of [{action:'network'},{action:'breath',query:'tea'}]){
  for(const includeItems of [false,true]){
    test('Late source changes invalidate '+op.action+' before release, titles='+includeItems,async t=>{
      const {ob,remember,action,db,add,writer,scans}=management(t);
      const id=add('source');
      remember('private body',{id:'a',sources:[id]});
      ob.native=async({ids})=>{
        assert.deepEqual(ids,['a']);
        return op.action==='network'?
          {mode:'concept',nodes:[{id:'node',kind:'tag',label:'topic',freq:1,buckets:ids,anchor:false}],edges:[]}:
          {threshold:0,total_candidates:1,passed_count:0,results:[]};
      };
      const run=writer.manager.run;
      writer.manager.run=async(...args)=>{
        const result=await run(...args);
        db.prepare('UPDATE messages SET revision=revision+1 WHERE id=?').run(id);
        return result;
      };
      await assert.rejects(action({...op,...includeItems&&{includeItems}}),{code:'memory_stale'});
      assert.deepEqual(scans,['list']);
    });
  }
}
