import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {probePhone} from '../../tests/phone-fixture.cjs';
import {addNote,openAccount,origin} from './web-account-fixture.mjs';

for(const baseline of ['absent','empty','existing'])test('Two pages adding notes preserve both creations with '+baseline+' notes',async t=>{
  const original=baseline==='existing'?[{id:'n',body:'original'}]:[];
  const {page,context,authority:{repo}}=await openAccount(t,{
    user:{name:'User'},roles:[{id:'a',name:'Synthetic'}],settings:{},messages:[],
    ...(baseline!=='absent'&&{notes:original})
  });
  const other=await context.newPage();
  other.setDefaultTimeout(6000);
  for(const tab of [page,other])await tab.goto(origin,{waitUntil:'networkidle'});
  await addNote(page,'first');
  const before=repo.apps.read().notes;
  assert.equal(before.length,original.length+1);
  const changes=await addNote(other,'second');
  const after=repo.apps.read().notes;
  assert.equal(after.length,before.length+1);
  assert.equal(after.filter(row=>row.value.body==='second').length,1);
  for(const {id,value} of before)assert.deepEqual(after.find(row=>row.id===id)?.value,value);
  assert.ok(!changes.some(row=>row.body.command?.remove));
  await other.reload({waitUntil:'networkidle'});
  assert.equal(repo.apps.read().notes.length,after.length);
});

for(const mode of ['explicit removal','same ID with missing list','same ID with empty list','same ID with existing notes'])test('Notes merge respects '+mode,async t=>{
  const removing=mode==='explicit removal';
  const prior=removing||mode==='same ID with existing notes'?[{id:'old',body:'Existing'}]:[];
  const {page,authority:{repo}}=await openAccount(t,{
    user:{name:'User'},roles:[{id:'a',name:'Synthetic'}],settings:{},messages:[],
    ...(mode!=='same ID with missing list'&&{notes:prior})
  },html=>probePhone(html,`globalThis.changeNotes=notes=>{state.notes=notes;return save();};`));
  await page.goto(origin,{waitUntil:'networkidle'});
  const incoming={id:'other',body:'From another page'};
  repo.apps.apply(randomUUID(),{action:'edit',kind:'note',id:incoming.id,revision:0,value:incoming});
  const saved=await page.evaluate(notes=>globalThis.changeNotes(notes),removing?[]:[...prior,{id:incoming.id,body:'Different'}]);
  assert.equal(saved,removing);
  assert.deepEqual(repo.apps.read().notes.map(n=>n.value).sort((a,b)=>a.id.localeCompare(b.id)),removing?[incoming]:[...prior,incoming]);
});
