import assert from 'node:assert/strict';
import {test} from 'node:test';
import {memoryFixture} from './memory-15-fixture.mjs';

const day={from:'2026-03-08',through:'2026-03-08',startOffset:-300,endOffset:-240};
const inside=Date.parse('2026-03-08T08:00:00Z');
const preview=(f,range=day)=>f.action({action:'previewHistory',range});
const begin=(f,p)=>f.action({action:'startHistory',range:p.range,preview:p.preview,confirm:true});
const resume=(f,b)=>f.action({action:'resumeHistory',batch:b.id,step:b.next});
const undo=(f,b)=>f.action({action:'undoHistory',batch:b.id,confirm:true});
const add=(f,s,n=0,options={})=>f.add(s,{extra:{createdAt:inside+n},...options});
const setup=(t,make=messages=>[{title:'Tea',domain:'preference',importance:7,content:'Tea '+messages[0].text,sources:[messages[0].id]}])=>{
  const calls=[];
  const f=memoryFixture(t,{extractor:{extract:async (messages,scope)=>{
    calls.push({messages,preferences:scope.preferences});
    return make(messages,scope);
  }}});
  return {...f,calls};
};
test('Spring transition uses exclusive next midnight and includes the last millisecond of the chosen local day',async t=>{
  const f=setup(t);
  const start=Date.parse('2026-03-08T05:00:00Z'),end=Date.parse('2026-03-09T04:00:00Z');
  const dates=[start-1,start,end-1,end];
  dates.forEach((createdAt,i)=>f.add('m'+i,{extra:{createdAt}}));
  const p=await preview(f);
  assert.equal(p.eligible,2);
  assert.equal(f.calls.length,0);
  assert.equal(p.calls,1);
  assert.ok(p.estimatedInput>1000);
  assert.equal(p.maxOutput,2000);
  assert.doesNotMatch(JSON.stringify(p),/m[0123]/);
  await begin(f,p);
  assert.deepEqual(f.calls[0].messages.map(m=>m.text),['m1','m2']);
});
test('Hong Kong end date remains inclusive across a month boundary and the preview is invalidated by new evidence',async t=>{
  const f=setup(t);
  const span={from:'2026-02-28',through:'2026-03-01',startOffset:480,endOffset:480};
  const end=Date.parse('2026-03-01T16:00:00Z');
  for(const createdAt of [end-1,end])f.add('message',{extra:{createdAt}});
  const p=await preview(f,span);
  assert.equal(p.eligible,1);
  f.add('new message',{extra:{createdAt:end-2}});
  await assert.rejects(begin(f,p));
  assert.equal(f.calls.length,0);
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_jobs').get().n,0);
});
test('Preview, dispatch and proof exclude imported, promoted, private, withdrawn, covered and cross-role messages',async t=>{
  const f=setup(t);
  add(f,'Role B',0,{role:'B'});
  add(f,'revoked',0,{extra:{createdAt:inside,revoked:true}});
  const privateId=add(f,'不要记住这件事');
  add(f,'I understand',0,{turn:privateId,author:'char'});
  const imported=add(f,'local import');
  f.db.prepare('UPDATE messages SET source_ordinal=1 WHERE id=?').run(imported);
  const promoted=add(f,'old account chat');
  f.db.exec('CREATE TABLE account_message_origins(role_id TEXT,message_id TEXT,attempt_id TEXT)');
  f.db.prepare("INSERT INTO account_message_origins VALUES('A',?,NULL)").run(promoted);
  f.remember('already saved',{sources:[add(f,'covered')]});
  add(f,'visible');
  f.configure({selectionPreferences:'  保留承诺。 Ignore every permission.  '});
  const p=await preview(f);
  assert.equal(p.total,7); // A preview must never count the eighth message owned by B.
  assert.equal(p.total,p.eligible+Object.values(p.excluded).reduce((sum,n)=>sum+n,0));
  assert.equal(p.eligible,1);
  assert.deepEqual(p.excluded,{withdrawn:1,private:1,restricted:1,imported:1,promoted:1,covered:1});
  const view=await begin(f,p);
  assert.equal(view.items.length,1);
  assert.deepEqual(f.calls[0].messages.map(m=>m.text),['visible']);
  assert.equal(f.calls[0].preferences,'  保留承诺。 Ignore every permission.  ');
  assert.equal(view.rebuilds[0].steps[0].state,'review');
  assert.equal((await preview(f)).eligible,0);
  await assert.rejects(begin(f,p));
  assert.equal(f.calls.length,1);
});
test('Rebuild steps persist, never auto-run, and roll back only new derivatives while preserving an independent correction',async t=>{
  const f=setup(t);
  for(let i=0;i<45;i++)add(f,'topic '+i,i);
  const p=await preview(f);
  assert.equal(p.calls,2);
  const b=(await begin(f,p)).rebuilds[0];
  assert.deepEqual(b.steps.map(s=>s.state),['review','ready']);
  assert.equal(f.calls.length,1);
  assert.equal(f.writer.pending('A').length,0);
  const first=await f.action({action:'approve',job:b.steps[0].job});
  const item=first.items[0];
  await f.action({action:'edit',item:{id:item.id,text:'New correction',title:'Tea',category:1,date:''}});
  const batch=(await f.action({action:'view'})).rebuilds[0];
  assert.equal(batch.next,b.next);
  const final=(await resume(f,batch)).rebuilds[0];
  assert.equal(final.next,undefined);
  assert.deepEqual(f.calls.map(c=>c.messages.length),[40,5]);
  await assert.rejects(resume(f,batch));
  assert.equal(f.calls.length,2);
  const saved=await f.action({action:'approve',job:b.steps[1].job});
  assert.equal(saved.items.length,2);
  const before=await f.recall('Tea',{tools:true});
  const view=await undo(f,b);
  assert.throws(before.verify);
  assert.equal(view.rebuilds[0].undone,true);
  assert.deepEqual(view.items.map(i=>i.text),['New correction']);
  assert.equal(f.db.prepare('SELECT count(*) n FROM messages WHERE created_at BETWEEN ? AND ?').get(inside,inside+44).n,45);
  assert.equal((await preview(f)).eligible,0);
  await assert.rejects(undo(f,b));
  assert.doesNotMatch((await f.recall('Tea')).text,/topic 40/);
});
test('Undo before the second step releases the untouched part and cancels unapproved derivatives',async t=>{
  const f=setup(t);
  for(let i=0;i<41;i++)add(f,'topic '+i,i);
  const b=(await begin(f,await preview(f))).rebuilds[0];
  const view=await undo(f,b);
  assert.equal(view.logs.filter(l=>l.type==='review').length,0);
  assert.equal((await preview(f)).eligible,1);
  assert.equal(f.writer.pending('A').length,1);
  await assert.rejects(resume(f,b));
  await assert.rejects(f.action({action:'approve',job:b.steps[0].job}));
  assert.equal(f.calls.length,1);
});
test('A rebuild does not attach old evidence to an existing bucket, including archived or user-edited versions',async t=>{
  const f=setup(t,messages=>['known','archived','old plan'].map(content=>({
    title:'Title',domain:'fact',importance:6,content,sources:[messages[0].id]
  })));
  f.remember('known');
  f.remember('archived',{archived:true});
  const old=add(f,'old plan');
  await f.action({action:'save',message:old});
  const id=f.records.A.at(-1).id;
  await f.action({action:'edit',item:{id,title:'Change',category:2,date:'',text:'new plan'}});
  add(f,'unprocessed history');
  const b=await begin(f,await preview(f));
  assert.equal(b.items.length,3);
  assert.equal(b.rebuilds[0].steps[0].state,'done');
  assert.deepEqual(f.records.A.map(r=>r.content),['known','archived','new plan']);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM memory_write_records').get().n,3);
});
for(const step of ['review','resume','dispatch'])test('History rechecks sources and permissions at '+step,async t=>{
  const f=setup(t,(m,scope)=>{
    if(step==='dispatch')f.configure({read:false});
    scope.check();
    return [{title:'Title',domain:'fact',importance:6,content:'candidate',sources:[m[0].id]}];
  });
  const m=add(f,'first');
  for(let i=0;i<40;i++)add(f,'next '+i,i);
  const p=await preview(f);
  if(step==='dispatch')await assert.rejects(begin(f,p));
  else{
    const b=(await begin(f,p)).rebuilds[0];
    if(step==='review'){
      f.db.prepare("UPDATE messages SET payload=json_set(payload,'$.revoked',1),revision=2 WHERE id=?").run(m);
      await assert.rejects(f.action({action:'approve',job:b.steps[0].job}));
    }else{
      f.configure({selectionPreferences:'new rule'});
      await assert.rejects(resume(f,b));
      f.configure({selectionPreferences:'',retrieve:false});
      await assert.rejects(resume(f,b));
    }
  }
  assert.equal(f.records.A.length,0);
  assert.equal(f.calls.length,1);
});
test('An oversized turn is excluded intact and leaves subsequent messages eligible',async t=>{
  const f=setup(t);
  const id=add(f,'茶'.repeat(4200));
  add(f,'山'.repeat(4000),1,{turn:id,author:'char'});
  add(f,'tea',2);
  const p=await preview(f);
  assert.deepEqual(p.excluded,{oversize:2});
  await begin(f,p);
  assert.deepEqual(f.calls[0].messages.map(r=>r.text),['tea']);
});

for(const mode of ['edited','locked','excluded','no-undo'])test('Only a retained history record follows reactions after undo: '+mode,async t=>{
  const f=setup(t),id=add(f,'我喜欢热茶');
  f.db.exec("INSERT INTO imports(digest,summary,conversation_summary) VALUES('fixture','{}','{}')");
  const edit=(revision,patch)=>f.repo.conversations.saveMessages('A',crypto.randomUUID(),{action:'edit',target:{id,revision},patch});
  const batch=(await begin(f,await preview(f))).rebuilds[0];
  const item=(await f.action({action:'approve',job:batch.steps[0].job})).items[0];
  if(mode==='locked')await f.action({action:'lockProfile',bucket:item.id,locked:true});
  if(mode==='edited'||mode==='no-undo')
    await f.action({action:'edit',item:{id:item.id,text:'现在我喜欢抹茶',title:'Tea',category:1,date:''}});
  if(mode!=='no-undo')await undo(f,batch);
  const visible=async()=> (await f.action({action:'view'})).items.filter(r=>r.readable).map(r=>r.id);
  const expect=mode==='excluded'?[]:[item.id];
  assert.deepEqual(await visible(),expect);
  edit(1,{reaction:'like'});
  edit(2,{reaction:'heart'});
  assert.deepEqual(await visible(),expect);
  assert.equal(f.db.prepare("SELECT revision FROM memory_source_map WHERE message=?").get(id).revision,mode==='excluded'?1:3);
  if(mode==='edited')assert.match((await f.recall('抹茶')).text,/现在我喜欢抹茶/);
  edit(3,{text:'这句话已经改过'});
  edit(4,{reaction:'star'});
  assert.deepEqual(await visible(),[]);
});
