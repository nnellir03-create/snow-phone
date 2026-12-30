import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {memoryFixture} from './memory-15-fixture.mjs';

const note=title=>({action:'writeNote',title,content:title,category:2,request:randomUUID(),tags:['海边'],folder:'旅行/冬日',space:'private:A'});
test('explicit role behavior is isolated and does not change the inherited global settings',async t=>{
  const f=memoryFixture(t,{account:true});
  const before=f.db.prepare("SELECT payload FROM app_records WHERE id='settings'").get();
  await f.action({action:'settings',value:{...f.writer.permissions('A').value,organize:true,recallRole:false,writeRole:false}});
  assert.equal(f.writer.permissions('A').read,false);
  assert.equal(f.writer.permissions('A').auto,false);
  assert.equal(f.writer.permissions('B').read,true);
  assert.deepEqual(f.db.prepare("SELECT payload FROM app_records WHERE id='settings'").get(),before);
  f.db.exec("UPDATE app_records SET payload='{}' WHERE id='settings'");
  await f.action({action:'settings',value:{...f.writer.permissions('A').value,recallRole:true,writeRole:true}});
  assert.equal(f.writer.permissions('A').read,true);
  assert.equal(f.writer.permissions('A').auto,true);
  assert.equal(f.writer.permissions('B').read,false);
  f.add('hello',{turn:'a'});f.add('reply',{turn:'a',author:'char'});
  assert.equal(f.writer.candidatesFor('A').length,1);
});

test('account manual merge is atomic, scoped and reversible until a subsequent edit',async t=>{
  const f=memoryFixture(t,{account:true});
  await f.action(note('车站'));const state=await f.action(note('海岸'));
  const sources=state.items.map(x=>({id:x.id,stamp:x.editStamp}));
  const merge={...note('行程'),action:'mergeNotes',sources};
  await assert.rejects(f.action({...merge,space:'private:B'}));
  const merged=await f.action(merge);
  assert.equal(merged.items.filter(i=>i.archived).length,2);
  const target=merged.items.find(i=>i.title==='行程');
  assert.ok(target.canUndoMerge);
  const undo={action:'undoMerge',space:'private:A',id:target.id,stamp:target.editStamp};
  const restored=await f.action(undo);
  assert.deepEqual(restored.items.filter(i=>!i.archived).map(i=>i.title).sort(),['海岸','车站']);
  await assert.rejects(f.action(undo));
  await assert.rejects(f.action(merge));
  const next=await f.action({...merge,request:randomUUID(),sources:restored.items.filter(i=>!i.archived).map(x=>({id:x.id,stamp:x.editStamp}))});
  const result=next.items.find(i=>!i.archived);
  await f.action({action:'label',ids:[sources[0].id],tags:['changed']});
  await assert.rejects(f.action({...undo,id:result.id,stamp:result.editStamp}));
  assert.equal((await f.action({action:'view'})).items.filter(i=>!i.archived).length,1);
});

test('account label stamps detect intervening metadata edits',async t=>{
  const f=memoryFixture(t,{account:true});
  const {items:[x]}=await f.action(note('A'));
  const op={action:'label',ids:[x.id],space:'private:A',stamps:[x.editStamp],tags:['first']};
  await f.action(op);
  await assert.rejects(f.action({...op,tags:['second']}));
  assert.deepEqual((await f.action({action:'view'})).items[0].tags,['first']);
});
