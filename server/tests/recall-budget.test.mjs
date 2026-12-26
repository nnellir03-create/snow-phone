import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {ContextBuilder,LanguageScenes} from '../dist/context.js';
import {textInput} from '../dist/contracts.js';
import {MemoryScheduler} from '../dist/memory/jobs.js';
import {memoryFixture} from './memory-15-fixture.mjs';

const html=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
const code=html.slice(html.indexOf('function worldbookTokens('),html.indexOf('function worldbookButton('));
const scene=new LanguageScenes().get('private-chat','text'),builder=new ContextBuilder();
const current={text:'Synthetic observatory'};
function build(input={},limit=24000,memoryReserve=0){
  return builder.build('private-chat',scene,{current,history:[],...input},{input:limit,memoryReserve,settings:{history:40}});
}
const size=b=>4+Object.values(b.tokens).reduce((a,b)=>a+b,0);
const base=size(build());
test('a whole latest exchange with multiple bubbles survives a large book at the exact boundary',()=>{
  const ref=(id,author='user')=>({id,author,withdrawable:false,revision:1,preview:id});
  const history=['start','part one','part two','part three'].map((text,i)=>({
    text,role:i?'assistant':'user',ref:ref(text,i?'char':'user')
  }));
  const chat={history,current:ref('current'),quotes:[history[1].ref]};
  const run=(input,count=8)=>builder.build('private-chat',scene,{current,history:[],...lore(['w'.repeat(2000)])},
    {input,chat,settings:{history:count},memoryReserve:200});
  const full=run(24000),limit=size(full)-full.tokens.worldbook;
  const b=run(limit);
  assert.deepEqual(b.messages.slice(-5).map(m=>m.content),[...history.map(m=>m.text),current.text]);
  assert.equal(b.chatRefs.size,5);
  assert.equal(b.selection.history,'included');
  assert.equal(b.selection.includedTurns,1);
  assert.equal(run(limit-1).selection.history,'budget');
  assert.equal(run(24000,0).selection.history,'disabled');
  assert.equal(size(b),limit);
  const withNote=(input,memories)=>builder.build('private-chat',scene,{current,history:[],memories},
    {input,chat:{...chat,localMemories:values=>values},settings:{history:8},memoryReserve:200});
  const note='independent manual note';
  const exact=size(withNote(24000,[note]));
  const marked=[history[1].text,history[2].text,note];
  assert.deepEqual(withNote(exact,marked).messages,withNote(exact,[note]).messages);
  assert.equal(withNote(exact-1,marked).tokens.memory,0);
  assert.equal(withNote(exact-1,marked).tokens.history,b.tokens.history);
  assert.equal(size(withNote(exact-1,marked)),limit);
});
test('an expired automatic retry cannot block recent eligible work',async t=>{
  let calls=0;
  const f=memoryFixture(t,{extractor:{async extract(){calls++;return []}}});
  f.configure({organize:true,interval:1,retry:true});
  f.add('older source',{hours:40});
  const job=f.writer.enqueue('A');
  f.db.prepare("UPDATE memory_jobs SET state='failed',created=?,attempts=1,retry_at=0 WHERE id=?").run(Date.now()-2*86400000,job);
  f.add('fresh source',{hours:1});
  await new MemoryScheduler(f.writer).tick(r=>r==='A');
  assert.equal(calls,1);
  assert.equal(f.db.prepare("SELECT attempts FROM memory_jobs WHERE id=?").get(job).attempts,1);
});
function lore(contents){
  const entries=contents.map((content,i)=>({name:'Line '+i,content,enabled:true,mode:'always'}));
  const books=[{enabled:true,roles:[],scenes:['chat'],name:'星图',entries,depth:2,budget:8000}];
  const worldbookLayout=[];
  const worldbook=vm.runInNewContext(code+'\nworldbookContext("chat","A",[],16000,worldbookLayout)',{worldbooks:()=>books,worldbookLayout});
  return {worldbook,worldbookLayout:JSON.parse(JSON.stringify(worldbookLayout))};
}
test('displayed lore estimates match the billing convention for multilingual text',()=>{
  for(const s of ['abcdefghi','中文🛰é','text '.repeat(50)])assert.equal(vm.runInNewContext(code+'\nworldbookTokens(s)',{s}),Math.ceil(Buffer.byteLength(s)/3));
});
test('an oversized entry cannot evict both neighbours or split original text',()=>{
  const data=lore(['  Alpha\n【not a separator】','界'.repeat(1000),'Beta 🛰  ']);
  const b=build(data,base+500);
  assert.ok(b.tokens.worldbook>0);
  assert.equal(b.messages.find(m=>m.content.startsWith('Worldbook entries')).content,
    'Worldbook entries\n【星图】\nLine 0\n  Alpha\n【not a separator】\nLine 2\nBeta 🛰  ');
  assert.equal(b.selection.worldbook,'partial');
  assert.equal(build(data).messages.find(m=>m.content.startsWith('Worldbook entries')).content,'Worldbook entries\n'+data.worldbook);
  assert.equal(build(data,base+10).selection.worldbook,'budget');
  assert.equal(build({worldbook:data.worldbook},base+500).tokens.worldbook,0);
  assert.equal(build({...data,worldbookLayout:[[1,2]]},base+500).tokens.worldbook,0);
  assert.equal(build({worldbookLimited:true}).selection.worldbook,'budget');
  assert.ok(textInput.safeParse({current,history:[],...data}).success);
});
test('history and always-on books leave room for verified memory without changing inputs',()=>{
  const input={...lore(['D'.repeat(1700),'E'.repeat(800)]),history:Array.from({length:30},(_,i)=>({role:'user',text:'past '+i+'x'.repeat(240)}))};
  const copy=structuredClone(input),limit=base+3800,b=build(input,limit,1200);
  assert.ok(size(b)<=limit-1200);
  assert.ok(b.tokens.worldbook&&b.tokens.history);
  assert.ok(b.messages.some(m=>m.content.startsWith('past 29')));
  assert.equal(builder.addCharacterMemories(b,[{id:'m',domain:['fact'],content:'M'.repeat(880)}],1200,4,'Background').selected.length,1);
  assert.ok(size(b)<=limit);
  assert.deepEqual(input,copy);
});
test('memory respects smaller and larger model windows even past the legacy cutoff',()=>{
  for(const [inputLimit,used,expected] of [[12000,11990,0],[54000,38000,1]]){
    const context={inputLimit,messages:[{role:'user',content:'next'}],tokens:{history:used,memory:0}};
    const result=builder.addCharacterMemories(context,[{id:'m',domain:['fact'],content:'atlas'}],1200,4,'Background');
    assert.equal(result.selected.length,expected);
  }
});

test('possessive names constrain birthday matches for both apostrophes',async t=>{
  const f=memoryFixture(t);
  for(const name of ['Alice','Bob','Li'])f.remember(name+' has a birthday in March.');
  for(const name of ['Bob','Tom','Li','Jo'])for(const suffix of ["'s",'’s']){
    const {injected}=await f.recall('When is '+name+suffix+' birthday?');
    assert.deepEqual(injected.map(row=>row.text),['Tom','Jo'].includes(name)?[]:[name+' has a birthday in March.']);
  }
});
test('manual memory cannot replace a fitting latest turn at the input boundary',()=>{
  const history=['prev','x'.repeat(1700),'y'.repeat(1719)].map((text,i)=>({role:i?'assistant':'user',text}));
  const run=(memories,limit=6144)=>builder.build('private-chat',scene,{current:{text:'next'},history,memories},
    {input:limit,settings:{history:12},memoryReserve:1200});
  const small='m'.repeat(60),large='m'.repeat(100);
  const sample=run([small]);
  assert.ok(sample.tokens.memory>0);
  assert.equal(sample.tokens.history,3459);
  const exact=size(sample);
  // Reproduce the same one-small-mark boundary independently of prompt length.
  assert.ok(run([large]).tokens.memory>sample.tokens.memory);
  for(const memories of [[large],[large,small],[history[1],large,small]]){
    const fitted=run(memories,exact);
    assert.deepEqual(fitted.messages.slice(-4,-1).map(m=>m.content),history.map(m=>m.text));
    assert.equal(fitted.tokens.memory,memories.includes(small)?sample.tokens.memory:0);
    assert.ok(size(fitted)<=6144);
    assert.ok(size(fitted)<=exact);
  }
  assert.equal(run([small],exact).tokens.memory,sample.tokens.memory);
  assert.equal(run([small],exact-1).tokens.history,3459);
  assert.equal(run([small],exact-1).tokens.memory,0);
});

test('short names constrain same-topic matches and unknown names yield nothing',async t=>{
  const f=memoryFixture(t);
  f.remember('Alice visits the observatory on Fridays.');
  f.remember('Bob visits the observatory on Mondays.');
  f.remember('Li visits the observatory on Tuesdays.');
  for(const name of ['Alice','Bob','Tom','Li','Jo']){
    const {injected}=await f.recall('What about '+name+' at the observatory?');
    assert.deepEqual(injected.map(row=>row.text.split(' ')[0]),name==='Tom'||name==='Jo'?[]:[name]);
  }
});
test('an older turn cannot displace a manual memory after JSON deduplication',()=>{
  const reply='"'.repeat(480),note='note '+ 'n'.repeat(180);
  const latest=[{role:'user',text:'last'},{role:'assistant',text:reply}];
  const data={history:latest,memories:[reply,note],worldbook:'lore'.repeat(400)};
  const limit=size(build(data))+1200;
  const first=build(data,limit,1200);
  const next=build({...data,history:[{role:'user',text:'o'.repeat(150)},...latest]},limit,1200);
  assert.ok(first.tokens.memory>0);
  assert.equal(next.tokens.memory,first.tokens.memory);
  assert.ok(next.messages.some(m=>m.content.includes(note)));
  assert.equal(next.selection.includedTurns,1);
  assert.ok(size(next)<=limit-1200);
});
test('local content does not mask an unavailable long-term search',async t=>{
  const f=memoryFixture(t),text='observatory',message=f.add(text,{hours:0});
  const run=f.writer.manager.run;
  f.writer.manager.run=async()=>{throw Error('private exception')};
  const context={messages:[{role:'user',content:text}],tokens:{memory:57}};
  await f.service.recall('owner',{...f.ref,message},message,'test-attempt',text,context,
    AbortSignal.timeout(5000),undefined,{recent:[]});
  assert.equal(context.selection.memory,'unavailable');
  assert.equal(context.selection.otherMemoryIncluded,true);
  f.writer.manager.run=run;
  assert.equal((await f.action({action:'view'})).logs.find(l=>l.type==='recall').reason,'unavailable');
});

test('a missed full sentence can still match a distinctive authorized topic',async t=>{
  const f=memoryFixture(t);
  f.remember('The observatory opens on Fridays.');
  f.remember('The observatory is closed.',{hidden:true});
  assert.equal((await f.recall('What about the observatory?')).injected.length,1);
  assert.equal((await f.recall('Good morning')).injected.length,0);
  f.configure({retrieve:false});
  assert.equal((await f.recall('What about the observatory?')).injected.length,0);
  f.configure({retrieve:true,read:false});
  assert.equal((await f.recall('What about the observatory?')).injected.length,0);
});
const locker='蒲公英车站的储物柜编号是 DOVE731，里面放着一把浅橙色的伞。';
const questions=[
  '今天路过蒲公英车站，才想起来还有东西没拿。咱们那个储物柜是几号，里面放了啥来着？用中文回我。',
  '绕了一圈回到蒲公英车站，储物柜编号我又给忘了。还记得吗？',
  '蒲公英车站的储物柜编号还记得吗？'
];
for(const [i,query] of questions.entries())test('Natural recall preserves the original question and exact evidence '+i,async t=>{
  const f=memoryFixture(t);
  const id=f.add(locker,{hours:240});
  f.remember(locker,{sources:[id]});
  f.remember('蒲公英车站的检票口在北侧。');
  f.remember('白桦车站的储物柜编号是 BIRCH，里面放着书。');
  f.remember('蒲公英车站的储物柜编号是 OTHER，里面放着书。',{role:'B'});
  const result=await f.recall(query);
  assert.deepEqual(result.injected.map(row=>row.text),[locker]);
  assert.equal(result.context.messages.at(-1).content,query);
  result.verify();
  f.db.prepare('UPDATE messages SET revision=revision+1 WHERE id=?').run(id);
  assert.throws(result.verify,{code:'memory_stale'});
  assert.deepEqual((await f.recall(query)).injected,[]);
});

test('Natural recall also matches an unrelated venue and item',async t=>{
  const f=memoryFixture(t),fact='月桂剧院的座位编号是紫藤。';
  f.remember(fact);
  const result=await f.recall('昨天经过月桂剧院，座位编号我忘了。还记得吗？');
  assert.deepEqual(result.injected.map(row=>row.text),[fact]);
});

for(const qualifier of ['小林的','李的','Jo 的','７号','七号','北门的','不是','别提','保密，','另一个'])
  test('Natural recall keeps qualifiers and refusals: '+qualifier,async t=>{
    const f=memoryFixture(t);
    f.remember(locker);
    const query=questions[1].replace('储物柜',qualifier+'储物柜');
    assert.deepEqual((await f.recall(query)).injected,[]);
  });

for(const mode of ['ambiguous','disabled','no retrieval','hidden','archived','private','other role','no lexical'])
  test('Natural recall declines unavailable or ambiguous evidence: '+mode,async t=>{
    const f=memoryFixture(t);
    f.remember((mode==='private'?'这件事请保密，':'')+locker,{hidden:mode==='hidden',archived:mode==='archived',role:mode==='other role'?'B':'A'});
    if(mode==='ambiguous')f.remember(locker.replace('DOVE731','OTHER'));
    if(mode==='disabled')f.configure({read:false});
    if(mode==='no retrieval')f.configure({retrieve:false});
    if(mode==='no lexical')f.configure({hybrid:{enabled:true,lexical:0,semantic:1,tags:0,links:0}});
    assert.deepEqual((await f.recall(questions[1])).injected,[]);
  });

test('no-match, budget, permission and failed search have distinct non-content reasons',async t=>{
  const f=memoryFixture(t);
  const ask=async()=> (await f.recall('observatory')).context.selection?.memory;
  assert.equal(await ask(),'no_match');
  assert.equal((await f.action({action:'view'})).logs.find(l=>l.type==='recall').reason,'no_match');
  f.remember('observatory '+'p'.repeat(1800));
  assert.equal(await ask(),'budget');
  f.configure({read:false});
  assert.equal(await ask(),'disabled');
  f.configure({read:true});
  f.writer.manager.run=async()=>{throw Error('synthetic private text')};
  assert.equal(await ask(),'unavailable');
});
test('a changed source is diagnosed without restoring its old text',async t=>{
  const f=memoryFixture(t),msg=f.add('blue observatory');
  f.remember('blue observatory',{sources:[msg]});
  f.db.prepare("UPDATE messages SET payload=json_set(payload,'$.text','changed'),revision=2 WHERE id=?").run(msg);
  const v=await f.action({action:'view'});
  assert.equal(v.items[0].readable,false);
  assert.equal(v.items[0].unavailableReason,'evidence');
  assert.equal((await f.recall('observatory')).injected.length,0);
});
test('failed automatic extraction reports a safe stage and a retry clears it',async t=>{
  let broken=true;
  const f=memoryFixture(t,{extractor:{async extract(){if(broken)throw Error('private failure payload');return []}}});
  f.configure({organize:true});
  f.add('synthetic source');
  const job=f.writer.enqueue('A');
  await assert.rejects(f.writer.execute('A',job));
  const view=async()=> (await f.action({action:'view'})).logs.find(x=>x.job===job);
  assert.equal((await view()).reason,'extraction');
  assert.ok(!JSON.stringify(await view()).includes('private failure payload'));
  broken=false;
  await f.writer.execute('A',job);
  assert.equal((await view()).reason,undefined);
});
