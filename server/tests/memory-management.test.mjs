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
