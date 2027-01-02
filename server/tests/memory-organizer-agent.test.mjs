import test from 'node:test';
import assert from 'node:assert/strict';
import {MemoryExtractor,MemoryScheduler} from '../dist/memory/jobs.js';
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
  return {...f,calls,run,respond:fn=>{reply=fn}};
}
const profileAction=(revision,markdown,locked=false,automatic=true)=>({
  action:'spaceProfile',space:'private:A',revision,markdown,locked,automatic
});
const manage=f=>f.action({action:'view',section:'manage'});
test('Space agent reads the authorized Markdown, appends a cited preference once and reports the outcome',async t=>{
  const f=fixture(t);
  await f.action(profileAction(0,'# Notes\nKeep this text.'));
  const text='I prefer jasmine tea.';
  const run=()=>f.run(text,({messages})=>({...plan,new:[{...claim(messages.at(-1),'Tea').new[0],domain:'preference'}]}));
  const first=await run();
  assert.equal(f.calls[0].input.profile_markdown,'# Notes\nKeep this text.');
  assert.equal(first.logs[0].batch.profileStatus,'appended');
  assert.equal((await manage(f)).spaces.markdown,'# Notes\nKeep this text.\n- '+text);
  const second=await run();
  assert.equal(second.logs[0].batch.profileStatus,'unchanged');
  assert.equal((await manage(f)).spaces.revision,2);
});
test('Automatic agent saves a full profile without a review click and uses it in the next batch',async t=>{
  const f=fixture(t);
  f.configure({write:true,review:false});
  await f.action(profileAction(0,'# Drinks'));
  const next='# Drinks\nI prefer green tea.';
  const result=await f.run('I prefer green tea.',()=>({...plan,profile_markdown:next}));
  assert.equal(result.logs[0].type,'done');
  assert.equal(result.logs[0].batch.profileStatus,'updated');
  assert.equal((await manage(f)).spaces.markdown,next);
  await f.run('I still prefer green tea.',()=>({...plan,profile_markdown:next}));
  assert.equal(f.calls.at(-1).input.profile_markdown,next);
  assert.equal((await manage(f)).spaces.revision,2);
});
for(const [label,user,change] of [
  ['unrelated source','I prefer green tea.','Alex is my spouse.'],
  ['only character background','I prefer green tea.','I like coffee.'],
  ['relationship supplied by user','Alex is my spouse.','Alex is my spouse.'],
  ['sensitive statement in a preference','I like my spouse Alex.','I like my spouse Alex.'],
  ['second relationship in Chinese','我喜欢喝茶。小林是我哥。','我喜欢喝茶。小林是我哥。'],
  ['second relationship in English','I prefer tea. Alex is my dad.','I prefer tea. Alex is my dad.'],
  ['second fact','我喜欢喝茶。我住在杭州。','我喜欢喝茶。我住在杭州。'],
  ['joined facts','I prefer tea and I live in Paris.','I prefer tea and I live in Paris.'],
  ['joined Chinese facts','我喜欢喝茶而且住在杭州。','我喜欢喝茶而且住在杭州。'],
  ['lost existing notes','I like tea.','I like tea.']
])test('Automatic profile checks '+label,async t=>{
  const f=fixture(t);
  f.configure({write:true,review:false});
  const before='# Drinks\nKeep my notes.';
  await f.action(profileAction(0,before));
  if(label==='only character background')f.add(change,{author:'char',extra:{author:'char'}});
  const result=await f.run(user,()=>({...plan,profile_markdown:label==='lost existing notes'?change:before+'\n- '+change}));
  if(label==='only character background')assert.ok(f.calls[0].input.background.some(r=>r.text===change&&r.author==='char'));
  assert.equal((await manage(f)).spaces.markdown,before);
  assert.equal(result.logs[0].type,'review');
});
test('Space agent sends independent Markdown changes to explicit user review',async t=>{
  const f=fixture(t);
  f.configure({review:true});
  await f.action(profileAction(0,'# Original'));
  const next='# Original\n\n## Tea\nI prefer green tea.';
  const result=await f.run('I prefer green tea.',()=>({...plan,profile_markdown:next}));
  const draft=result.logs.find(l=>l.type==='review');
  assert.equal(draft?.profileDraft,next);
  assert.equal((await manage(f)).spaces.markdown,'# Original');
  await assert.rejects(f.action({action:'approve',job:draft.job}),/memory_change_unconfirmed/);
  await f.action({action:'approve',job:draft.job,profileRevision:draft.profileRevision});
  assert.equal((await manage(f)).spaces.markdown,next);
  assert.equal(materials(f.writer,'A').length,0);
});
test('Space agent never transmits a locked, disabled or over-budget profile',async t=>{
  for(const [locked,automatic,budget] of [[true,true,8000],[false,false,8000],[false,true,4]]){
    const f=fixture(t);
    f.configure({budget});
    await f.action(profileAction(0,'Secret profile',locked,automatic));
    await f.run('A normal conversation.',()=>({}));
    assert.doesNotMatch(JSON.stringify(f.calls[0].input),/Secret profile/);
    assert.equal((await manage(f)).spaces.markdown,'Secret profile');
  }
});
test('Space agent ignores stale drafts and strips old profile text from review after a lock',async t=>{
  const f=fixture(t);
  await f.action(profileAction(0,'Original'));
  f.configure({review:true});
  const result=await f.run('Tea is my favorite.',()=>({...plan,profile_markdown:'Private new proposal'}));
  const draft=result.logs.find(l=>l.type==='review');
  await f.action(profileAction(1,'Manual content',true));
  const view=await f.action({action:'view',section:'organizer'});
  assert.doesNotMatch(JSON.stringify(view),/Private new proposal|Original/);
  await assert.rejects(f.action({action:'approve',job:draft.job,profileRevision:1}),/memory_stale/);
  await f.action({action:'reject',job:draft.job});
  assert.equal((await manage(f)).spaces.markdown,'Manual content');
});
test('Space agent keeps the current profile private across bindings and preserves explicit opt-outs',async t=>{
  const f=fixture(t);
  await f.action(profileAction(0,'Private notes'));
  const shared=(await f.action({action:'spaceCreate',name:'Tea room'})).spaces.choices[0].id;
  await f.action({action:'spaceBind',target:shared});
  await f.action({...profileAction(0,'Shared notes'),space:shared});
  await f.run('I like mint.',({messages})=>({...plan,new:[{...claim(messages[0],'Mint').new[0],domain:'preference'}],profile:[]}));
  assert.equal(f.calls[0].input.profile_markdown,'Shared notes');
  assert.doesNotMatch(JSON.stringify(f.calls),/Private notes/);
  assert.equal((await manage(f)).spaces.markdown,'Shared notes');
  await f.action({action:'spaceBind',target:'private'});
  assert.equal((await manage(f)).spaces.markdown,'Private notes');
});
test('Space agent considers early candidates and private folders without leaking other spaces',async t=>{
  const f=fixture(t);
  await f.run('Juniper meets on Fridays.',({messages})=>claim(messages[0],'Juniper'));
  const id=(await f.action({action:'spaceCreate',name:'Other'})).spaces.choices[0].id;
  await f.action({action:'spaceBind',target:id});
  await f.action({action:'spaceFolder',space:id,path:'Other space'});
  await f.action({action:'spaceBind',target:'private'});
  await f.action({action:'spaceFolder',space:'private:A',path:'Trips/Family'});
  f.add('Juniper now meets on Mondays.');
  for(let i=0;i<13;i++)f.add('Coffee with milk '+i);
  await f.run('Sunny day.',()=>({}));
  const packet=f.calls.at(-1).input;
  assert.ok(packet.related?.some(r=>r.title==='Juniper'));
  assert.ok(packet.folders.includes('Trips/Family'));
  assert.ok(!packet.folders.includes('Other space'));
});
test('Space agent rechecks profile edits during model work and does not infer another person’s preferences',async t=>{
  const f=fixture(t);
  await f.action(profileAction(0,'Original'));
  await f.run('My sister likes tea.',({messages})=>({...plan,new:[{...claim(messages[0],'Tea').new[0],domain:'preference'}]}));
  assert.equal((await manage(f)).spaces.markdown,'Original');
  await assert.rejects(f.run('I like plums.',async({messages})=>{
    // Simulate a separate writer without waiting on the active extraction's action queue.
    assert.equal(f.db.prepare('UPDATE memory_spaces SET markdown=?, locked=1, revision=revision+1 WHERE id=? AND revision=1')
      .run('New manual profile','private:A').changes,1);
    return {...claim(messages.at(-1),'Plums'),profile:['new1']};
  }));
  assert.equal((await manage(f)).spaces.markdown,'New manual profile');
  assert.ok(!materials(f.writer,'A').some(n=>n.title==='Plums'));
});
test('Scheduled organizer reconstructs the last ten messages in order and saves a shared event',async t=>{
  const f=fixture(t);
  f.configure({review:false,write:true,automaticRecall:true});
  const scheduler=new MemoryScheduler(f.writer);
  await f.action(profileAction(0,'# Trips'));
  const history=[];
  for(let i=0;i<6;i++){
    const text='I watched the Cedar sunset '+i;
    const turn=f.add(text,{hours:0,extra:{author:'user'}});
    f.add('I remember '+i,{hours:0,author:'char',turn,extra:{author:'char'}});
    history.push(text,'I remember '+i);
  }
  f.respond(({messages})=>({...plan,profile_markdown:'# Trips\nI watched the Cedar sunset 5.',main:{...claim(messages.at(-1),'Cedar sunset').new[0],domain:'event'}}));
  await scheduler.tick(r=>r==='A');
  assert.equal(f.calls.length,0);
  assert.equal((await manage(f)).spaceQueued,5);
  assert.equal((await manage(f)).spaceSchedule.status,'scheduled');
  f.db.prepare("UPDATE memory_space_clock SET due=0 WHERE space='private:A'").run();
  await scheduler.tick(r=>r==='A');
  assert.equal(f.calls.length,1);
  const {body,input}=f.calls[0];
  assert.equal(input.messages.length,6);
  assert.deepEqual(input.recent.map(ref=>(ref[0]==='m'?input.messages:input.background)[Number(ref.slice(1))-1].text),history.slice(-10));
  assert.match(body.messages[0].content,/shared experience/i);
  const view=await f.action({action:'view'});
  assert.equal(view.logs[0].batch.written,1);
  assert.equal(view.logs[0].batch.candidates,6);
  assert.equal(view.logs[0].batch.profileStatus,'updated');
  assert.equal(view.spaces.markdown,'# Trips\nI watched the Cedar sunset 5.');
  assert.equal(view.logs[0].batch.background,6);
  assert.equal(materials(f.writer,'A').length,1);
  await scheduler.tick(r=>r==='A');
  assert.equal(f.calls.length,1);
});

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
