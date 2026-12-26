import assert from 'node:assert/strict';
import {test} from 'node:test';
import {OBAdapter} from '../dist/memory/ob.js';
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
