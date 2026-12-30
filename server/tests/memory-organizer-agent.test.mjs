import test from 'node:test';
import assert from 'node:assert/strict';
import {MemoryExtractor} from '../dist/memory/jobs.js';
import {memoryFixture,extractClaim} from './memory-15-fixture.mjs';
import {materials} from '../dist/memory/catalog.js';

const plan={main:null,new:[],update:[],merge:[],links:[]};
function claim(m,title,content=m.text){
  return {...plan,new:[{title,content,domain:'fact',importance:7,sources:[m.id],tags:[],folder:'Places'}]};
}
function fixture(t){
  const calls=[];
  let reply;
  const extractor=new MemoryExtractor({snapshot:(_revision,scene)=>({id:'only',revision:1,model:scene,
    protocol:'openai-compatible',base:'https://synthetic.example.test/v1/',key:'synthetic',parameters:{tokens:2000}})},
    async(_url,init)=>{
      const body=JSON.parse(init.body);
      const input=JSON.parse(body.messages[1].content);
      calls.push({body,input});
      const result=await reply(input);
      return Response.json({choices:[{message:{role:'assistant',content:JSON.stringify(result)},finish_reason:'stop'}]});
    });
  const f=memoryFixture(t,{account:true,extractor});
  f.configure({organize:true,structure:true,budget:8000,organizerAgent:true});
  async function run(text,fn){reply=fn;f.add(text);return extractClaim(f)}
  return {...f,calls,run};
}
test('Account organizer can request additional evidence, then stop with a batch-specific receipt',async t=>{
  const f=fixture(t);
  const view=await f.run('Cedar opens at noon',({messages,lookup})=>{
    if(!lookup)return {lookup:'Cedar'};
    assert.deepEqual(lookup,{query:'Cedar',added:0});
    return claim(messages[0],'Cedar');
  });
  assert.equal(f.calls.length,2);
  assert.ok(f.calls.reduce((n,c)=>n+c.body.max_tokens,0)<=2000);
  assert.ok(f.calls.reduce((n,c)=>n+Buffer.byteLength(c.body.messages[1].content),0)<=20000);
  assert.equal(materials(f.writer,'A').length,1);
  assert.equal(view.logs[0].batch.lookups,1);
  assert.equal(view.logs[0].batch.written,1);
  const second=await f.run('Cedar is still here',()=>({}));
  assert.equal(second.logs[0].batch.written,0);
  assert.equal(second.logs[0].batch.examined,1);
  assert.equal(f.calls.length,3);
});
test('Repeated or invented queries never dispatch another request or commit a partial proposal',async t=>{
  for(const [query,count] of [['Cedar',2],['Foreign',1]]){
    const f=fixture(t);
    await assert.rejects(f.run('Cedar opens at noon',()=>({lookup:query})));
    assert.equal(f.calls.length,count);
    assert.equal(materials(f.writer,'A').length,0);
  }
});
test('A disabled organizer does not enable multi-step output',async t=>{
  const f=fixture(t);
  f.configure({organizerAgent:false});
  await assert.rejects(f.run('Cedar opens at noon',()=>({lookup:'Cedar'})));
  assert.equal(f.calls.length,1);
});
test('Lookup can follow an excerpt twice, but only inside the same authorized space',async t=>{
  const f=fixture(t);
  f.db.exec("UPDATE memory_settings SET value=json_set(value,'$.organize',json('true')) WHERE role_id='B'");
  await savePrior(f,'Cedar','Cedar references Juniper');
  await savePrior(f,'Juniper','Juniper references Maple');
  await savePrior(f,'Maple','Maple theorem');
  await savePrior(f,'Juniper','Juniper forbidden','B');
  let count=0;
  const result=await f.run('Cedar',({related,lookup})=>{
    assert.doesNotMatch(JSON.stringify(related),/forbidden/);
    count++;
    assert.equal(related.length,count);
    if(count===1)return {lookup:'Juniper'};
    assert.equal(lookup.added,1);
    if(count===2)return {lookup:'Maple'};
    assert.equal(related.at(-1).content,'Maple theorem');
    return {};
  });
  assert.equal(result.logs[0].batch.lookups,2);
  assert.equal(f.calls.length,3);
  assert.equal(f.calls.reduce((n,c)=>n+c.body.max_tokens,0),2000);
});
test('A changed grant between decisions ends the loop without writing',async t=>{
  const f=fixture(t);
  await assert.rejects(f.run('Cedar',()=>{
    f.configure({organizerAgent:false});
    return {lookup:'Cedar'};
  }));
  assert.equal(f.calls.length,1);
  assert.equal(materials(f.writer,'A').length,0);
});
test('Approval and rejection keep the exact proposed and committed counts without repeating a call',async t=>{
  const f=fixture(t);
  f.configure({review:true});
  const submit=async(text)=> (await f.run(text,({messages})=>claim(messages[0],'Cedar'))).logs.find(l=>l.type==='review');
  const draft=await submit('Cedar opens at noon');
  assert.deepEqual([draft.batch.proposed,draft.batch.written],[1,0]);
  const done=await f.action({action:'approve',job:draft.job});
  assert.equal(done.logs.find(l=>l.job===draft.job).batch.written,1);
  await assert.rejects(f.action({action:'approve',job:draft.job}));
  const reused=await submit('Cedar opens at noon');
  const repeated=await f.action({action:'approve',job:reused.job});
  const batch=repeated.logs.find(l=>l.job===reused.job).batch;
  assert.deepEqual([batch.proposed,batch.written,batch.reused],[1,0,1]);
  const reject=await submit('Cedar closes at night');
  const rejected=await f.action({action:'reject',job:reject.job});
  assert.equal(rejected.logs.find(l=>l.job===reject.job).batch.written,0);
  assert.equal((await extractClaim(f)).logs.filter(l=>l.type==='review').length,0);
  assert.equal(f.calls.length,3);
  assert.equal(materials(f.writer,'A').length,1);
});
test('Dated changes and relationships require review, hypotheses stay outside ordinary recall',async t=>{
  const f=fixture(t);
  const result=await f.run('Cedar appointment cancelled on 2026-08-03',({messages})=>{
    const e=claim(messages[0],'Cedar').new[0];
    return {...plan,new:[{...e,domain:'event',details:{eventOn:'2026-08-03',state:'cancelled'}},
      {...e,title:'Ash',domain:'relationship',content:'Cedar and Ash met'},
      {...e,title:'Pattern',domain:'inference',content:'Cedar may prefer early visits'}]};
  });
  const draft=result.logs.find(l=>l.type==='review');
  assert.equal(draft.batch.proposed,3);
  assert.equal(materials(f.writer,'A').length,0);
  await f.action({action:'approve',job:draft.job});
  const rows=materials(f.writer,'A');
  assert.deepEqual(rows.find(m=>m.domain==='event').details,{eventOn:'2026-08-03',state:'cancelled'});
  assert.ok(f.writer.filteredDomain({domain:[rows.find(m=>m.title==='Pattern').domain]}));
});
test('A correction retains the previous version and a later cross-period merge needs approval',async t=>{
  const f=fixture(t);
  const save=title=>({messages})=>claim(messages[0],title);
  await f.run('Cedar departs at noon',save('Cedar'));
  const old=materials(f.writer,'A')[0];
  const correction=await f.run('Correction: Cedar departs at three',({messages,related})=>({
    ...plan,update:[{...claim(messages[0],'Cedar','Cedar departs at three').new[0],update:related[0].reference,reason:'direct correction'}]
  }));
  assert.equal(correction.logs[0].batch.written,1);
  const previous=materials(f.writer,'A').find(r=>r.id===old.id);
  assert.ok(previous.archived);
  assert.equal(previous.version,old.version+1);
  assert.equal(previous.content,old.content);
  await f.run('Cedar train departs at three',save('Cedar train'));
  const draft=await f.run('Cedar train and Cedar are the same train',({messages,related})=>({
    ...plan,merge:[{...claim(messages[0],'Cedar','Cedar train departs at three').new[0],
      merge:related.map(r=>r.reference),reason:'explicit equivalence'}]
  }));
  const review=draft.logs.find(l=>l.type==='review');
  assert.equal(review.batch.written,0);
  assert.equal(materials(f.writer,'A').filter(r=>!r.archived).length,2);
  await f.action({action:'approve',job:review.job});
  assert.equal(materials(f.writer,'A').filter(r=>!r.archived).length,1);
});
test('A no-lookup instruction and a small remaining packet budget each suppress additional searches',async t=>{
  for(const text of ['Do not search my memories. Cedar opens at noon.','Cedar '+'a'.repeat(10000)]){
    const f=fixture(t);
    await f.run(text,()=>({}));
    assert.equal(f.calls.length,1);
    assert.doesNotMatch(f.calls[0].body.messages[0].content,/exact phrase/);
  }
});
test('The last model response cannot issue a third search',async t=>{
  const f=fixture(t);
  const words=['Cedar','Maple','Ash'];
  await assert.rejects(f.run(words.join(' '),()=>({lookup:words[f.calls.length-1]})));
  assert.equal(f.calls.length,3);
  assert.doesNotMatch(f.calls[2].body.messages[0].content,/exact phrase/);
  assert.equal(materials(f.writer,'A').length,0);
});
test('Restoring a revoked setting does not revive an in-flight request or its main-chat capability',async t=>{
  const f=fixture(t);
  const stored=f.writer.permissions('A').value;
  const message=f.add('Cedar is near the river');
  const main=f.service.openTools('owner',{...f.ref,message},message,crypto.randomUUID());
  const updates=[];
  await assert.rejects(f.run('Cedar',({lookup})=>{
    if(lookup)return {};
    for(const enabled of [false,true]){
      updates.push(f.action({action:'settings',value:{...stored,organizerAgent:enabled}}));
    }
    return {lookup:'Cedar'};
  }));
  await Promise.all(updates);
  assert.throws(main.verify);
  assert.equal(f.calls.length,1);
  assert.equal(materials(f.writer,'A').length,0);
});
test('Automatic chat recall sees only committed records while organization is waiting on the provider',async t=>{
  const f=fixture(t);
  f.configure({automaticRecall:true});
  await f.run('Cedar opens at noon',({messages})=>claim(messages[0],'Cedar'));
  const started=Promise.withResolvers(),finish=Promise.withResolvers();
  const task=f.run('Cedar is closed today',async({messages})=>{
    started.resolve();
    await finish.promise;
    return claim(messages[0],'Cedar');
  });
  await started.promise;
  try{
    const message=f.add('Cedar');
    const main=f.service.openTools('owner',{...f.ref,message},message,crypto.randomUUID());
    const context={messages:[{role:'user',content:'Cedar'}],tokens:{memory:0}};
    await main.recallAccount(context,AbortSignal.timeout(3000),()=>{});
    assert.match(JSON.stringify(context.messages),/Cedar opens at noon/);
    assert.doesNotMatch(JSON.stringify(context.messages),/closed today/);
    assert.equal(f.db.prepare('SELECT count(*) n FROM memory_recall_logs').get().n,0);
    assert.ok(!main.definitions.some(d=>d.name==='lookup'));
    assert.equal(f.calls.length,2);
  }finally{finish.resolve();await task}
});
test('Foreground and background writers reuse one eligible identical entity with separate receipts',async t=>{
  const f=fixture(t);
  const text='Cedar opens at noon',title='Cedar';
  const started=Promise.withResolvers(),finish=Promise.withResolvers();
  const task=f.run(text,async({messages})=>{
    started.resolve();
    await finish.promise;
    return claim(messages[0],title);
  });
  await started.promise;
  const message=f.add(text);
  const main=f.service.openTools('owner',{...f.ref,message},message,crypto.randomUUID());
  const write=main.use({name:'remember_character_memory',arguments:{title,domain:'fact',content:text}},AbortSignal.timeout(5000));
  finish.resolve();
  const [view,result]=await Promise.all([task,write]);
  assert.equal(result.status,'unchanged');
  const records=f.db.prepare('SELECT * FROM memory_write_records').all();
  assert.equal(records.length,2);
  assert.equal(new Set(records.map(r=>r.bucket)).size,1);
  assert.equal(new Set(records.map(r=>r.job)).size,2);
  assert.equal(materials(f.writer,'A').length,1);
  assert.equal(view.logs.find(l=>l.batch).batch.written,1);
});

for(const [mode,settings] of Object.entries({normal:{},disabled:{retrieve:false},read:{read:false},role:{recallRole:false},structure:{structure:false},refusal:{}})){
  for(const kind of ['relationship','completed','cancelled','changed'])test('Reduced lookup never bypasses review '+mode+' '+kind,async t=>{
    const f=fixture(t);
    f.configure(settings);
    const view=await f.run((mode==='refusal'?'Do not search my memories. ':'')+'Cedar visited Maple',({messages})=>{
      const entry=claim(messages[0],'Cedar').new[0];
      return {...plan,new:[kind==='relationship'?{...entry,domain:kind}:{...entry,domain:'event',details:{state:kind}}]};
    });
    assert.equal(view.logs[0].type,'review');
    assert.equal(view.logs[0].batch.proposed,1);
    assert.equal(view.logs[0].batch.written,0);
    assert.equal(view.logs[0].batch.lookups,0);
    assert.equal(materials(f.writer,'A').length,0);
  });
}
for(const type of ['related','before','causes','partOf','updates','samePerson'])test('Agent relationship proposal needs review '+type,async t=>{
  const f=fixture(t);
  const view=await f.run('Cedar visited Maple',({messages:[m]})=>({...plan,
    new:[claim(m,'Cedar','Cedar arrived').new[0],claim(m,'Maple','Maple arrived').new[0]],
    links:[{source:'new1',target:'new2',type,description:'travel',weight:0.8,sources:[m.id]}]}));
  assert.equal(view.logs[0].type,'review');
  assert.equal(materials(f.writer,'A').length,0);
});
async function savePrior(f,title,content,role='A'){
  const message=f.add('Independent source',{role});
  const saved=await f.writer.rememberFromChat(role,message,message,{title,content,domain:'fact'},()=>{});
  assert.equal(saved.status,'saved');
  return saved.id;
}
for(const table of ['memory_job_origins','memory_write_records']){
  for(const timing of ['initial','next','returned'])test('No stale graph evidence '+table+' '+timing,async t=>{
    const f=fixture(t);
    const id=await savePrior(f,'Cedar','Cedar BAYTIDE body');
    const remove=()=>f.db.prepare('DELETE FROM '+table+' WHERE job=(SELECT job FROM memory_write_records WHERE bucket=?)').run(id);
    if(timing==='initial')remove();
    const run=f.run('Cedar',({messages,lookup})=>{
      if(timing==='initial')return lookup?{}:{lookup:'Cedar'};
      if(!lookup)remove();
      return timing==='next'&&!lookup?{lookup:'Cedar'}:claim(messages[0],'Cedar');
    });
    if(timing==='initial'){
      await run;
      assert.equal(f.calls.length,2);
      assert.doesNotMatch(JSON.stringify(f.calls),/BAYTIDE/);
    }else{
      await assert.rejects(run);
      assert.equal(f.calls.length,1);
    }
    assert.equal(materials(f.writer,'A').length,1);
  });
}
for(const type of ['related','before','causes','partOf','updates','samePerson']){
  for(const refused of [false,true])test('An unapproved graph edge cannot be stored '+type+' refusal='+refused,async t=>{
    const f=fixture(t);
    if(!refused)f.configure({retrieve:false});
    await assert.rejects(f.run((refused?'Do not search my memories. ':'')+'Cedar visited Maple',({messages:[m]})=>({...plan,
      new:[claim(m,'Cedar','Cedar arrived').new[0],claim(m,'Maple','Maple arrived').new[0]],
      links:[{source:'new1',target:'new2',type,description:'travel',weight:0.8,sources:[m.id]}]})),/Comparison disabled/);
    assert.equal(materials(f.writer,'A').length,0);
    assert.equal(f.db.prepare('SELECT count(*) n FROM memory_relations').get().n,0);
  });
}
