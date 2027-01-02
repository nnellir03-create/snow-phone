import {test} from 'node:test';
import assert from 'node:assert/strict';
import {memoryFixture} from './memory-15-fixture.mjs';
import {MemoryScheduler} from '../dist/memory/jobs.js';
import {spaceView} from '../dist/memory/spaces.js';
import {chatContext} from '../dist/business/chat-context.js';
import {ContextBuilder,LanguageScenes} from '../dist/context.js';

function setup(t){
  const packets=[],backgrounds=[];
  const f=memoryFixture(t,{account:true,extractor:{
    async extract(messages,scope){
      scope.check();backgrounds.push(scope.background);packets.push(messages.map(m=>m.id));
      return [{title:'Train',content:messages[0].text,domain:'event',importance:6,sources:[messages[0].id]}];
    },
    async summarize(input,scope){
      scope.check();
      return {sections:[{column:'Progress',text:'Earlier train journey',sources:[input.messages[0].id]}],events:[]};
    }
  }});
  f.configure({organize:true,review:false,write:true,stage:{enabled:true,care:false,columns:['Progress']}});
  f.db.exec("UPDATE memory_settings SET value=(SELECT value FROM memory_settings WHERE role_id='A') WHERE role_id='B'");
  const add=(text,opts={})=>f.add(text,{hours:0,extra:{author:opts.author??'user'},...opts});
  function pair(i,role='A'){
    const turn=add('Train journey '+i,{role});
    add('Recorded trip '+i,{role,author:'char',turn});
    return turn;
  }
  const due=()=>f.db.prepare("UPDATE memory_space_clock SET due=0 WHERE space='private:A' AND role_id='A'").run();
  const poll=()=>new MemoryScheduler(f.writer).tick(r=>r==='A');
  return {...f,packets,backgrounds,add,pair,due,poll};
}

test('Automatic agent retries a failed sub-batch without taking fresh messages below five',async t=>{
  const f=setup(t);
  f.configure({retry:true});
  const ids=Array.from({length:4},(_,i)=>f.pair(i));
  const id=f.add('Manual train note');
  await f.action({action:'spaceQueue',space:'private:A',selection:[{id,revision:1}]});
  await f.poll();f.due();
  const jobs=f.writer.claimSpace('A');
  assert.equal(jobs.length,2);
  const failed=jobs.find(j=>!j.selected);
  await f.writer.execute('A',jobs.find(j=>j.selected).job,false);
  f.db.prepare("UPDATE memory_jobs SET state='failed',attempts=1,retry_at=0 WHERE id=?").run(failed.job);
  const status=await f.action({action:'view',section:'organizer'});
  assert.equal(status.spaceSchedule.retrying,true);
  assert.equal(status.spaceQueued,4);
  f.due();await f.poll();
  assert.deepEqual(f.packets,[[id],ids]);
  assert.equal(f.writer.candidatesFor('A',true).length,0);
  f.pair(8);f.due();await f.poll();
  assert.equal(f.packets.length,2);
});

test('One shared clock reschedules both members while each private conversation keeps its own five sources',async t=>{
  const f=setup(t);
  const space=(await f.action({action:'spaceCreate',name:'Team'})).spaces.choices[0].id;
  await f.action({action:'spaceBind',target:space});
  f.db.prepare("INSERT INTO memory_bindings VALUES('B',?)").run(space);
  const roles=['A','B'],ids=new Map();
  for(const role of roles){
    ids.set(role,Array.from({length:5},(_,i)=>f.pair(i,role)));
    assert.deepEqual(f.writer.claimSpace(role),[]);
  }
  const now=Date.now();
  await f.action({action:'spacePolicy',space,revision:0,interval:17});
  const clocks=f.db.prepare('SELECT due FROM memory_space_clock WHERE space=?').all(space);
  assert.equal(clocks.length,1);
  assert.ok(clocks.every(c=>c.due>=now+17*60000));
  const views=roles.map(role=>spaceView(f.writer,role));
  assert.equal(views.length,2);
  for(const view of views){
    assert.equal(view.members.length,2);
    assert.equal(view.due,clocks[0].due);
  }
  f.db.prepare('UPDATE memory_space_clock SET due=0 WHERE space=?').run(space);
  const jobs=f.writer.claimSpace('A');
  assert.equal(jobs.length,2);
  for(const role of roles){
    const owned=jobs.filter(j=>j.role===role);
    assert.equal(owned.length,1);
    const sources=f.db.prepare('SELECT message FROM memory_source_map WHERE role_id=? AND job=? ORDER BY rowid').all(role,owned[0].job);
    assert.equal(sources.length,5);
    assert.deepEqual(sources.map(s=>s.message),ids.get(role));
    assert.deepEqual(f.writer.claimSpace(role),[]);
  }
});

test('Space clock survives scheduler replacement, combines 4 automatic + 1 selected and separates extraction',async t=>{
  const f=setup(t);
  const ids=Array.from({length:4},(_,i)=>f.pair(i));
  f.pair(9,'B');
  f.add('Second bubble',{author:'char',turn:ids[0]});
  const id=f.add('Hand selected train journey');
  assert.equal(f.writer.candidatesFor('A',true).length,4);
  await f.poll();f.due();await f.poll();
  assert.deepEqual(f.packets,[]);
  await f.action({action:'spaceQueue',space:'private:A',selection:[{id,revision:1}]});
  await f.poll();
  assert.deepEqual(f.packets,[]);
  assert.equal(f.writer.candidatesFor('A',true).length,5);
  f.due();await f.poll();
  assert.deepEqual(f.packets,[[id],ids]);
  assert.deepEqual(f.backgrounds[0],[]);
  assert.ok(f.backgrounds[1].some(m=>m.author==='char'&&m.text==='Recorded trip 0'));
  assert.ok(!f.backgrounds[1].some(m=>m.text==='Hand selected train journey'||m.text==='Recorded trip 9'));
  assert.equal(f.writer.candidatesFor('B',true).length,1);
  assert.equal(f.db.prepare("SELECT state FROM memory_jobs WHERE mode='selected'").get().state,'review');
  assert.equal(f.writer.candidatesFor('A',true).length,0);
});
test('Manual queue rejects foreign, stale, duplicate and non-user sources. A selection cannot bypass five.',async t=>{
  const f=setup(t),id=f.add('User trip');
  for(const selection of [[{id:f.add('Foreign',{role:'B'}),revision:1}],[{id,revision:2}],
      [{id,revision:1},{id,revision:1}],[{id:f.add('Answer',{author:'char'}),revision:1}]]){
    assert.throws(()=>f.writer.queueSelected('A',selection));
  }
  await f.action({action:'spaceQueue',space:'private:A',selection:[{id,revision:1}]});
  await f.action({action:'spaceCheck',space:'private:A'});
  assert.deepEqual(f.packets,[]);
  f.db.prepare('UPDATE messages SET deleted=1 WHERE id=?').run(id);
  assert.deepEqual(f.writer.candidatesFor('A',true),[]);
});
test('Oldest twenty candidates per conversation, no automatic backfill or withdrawn replies',async t=>{
  const f=setup(t);
  f.configure({organize:false});f.pair(999);f.configure({organize:true,stage:undefined});
  const old=f.pair(777);
  f.db.prepare("UPDATE messages SET deleted=1 WHERE turn_id=? AND author='char'").run(old);
  const ids=Array.from({length:23},(_,i)=>f.pair(i));
  await f.poll();f.due();await f.poll();
  assert.deepEqual(f.packets,[ids.slice(0,20)]);
  assert.ok(f.backgrounds[0].length+20<=48);
  assert.equal(f.writer.candidatesFor('A',true).length,3);
});
test('Optional dialogue review keeps only this phase, exact Unicode excerpts and live consent',async t=>{
  const f=setup(t);
  const options={...f.writer.permissions('A').value.stage,dialogueReview:true,reviewTitle:'我的回顾'};
  f.configure({stage:options,read:true,retrieve:true});
  f.pair(1);
  await f.action({action:'summarize'});
  const raw='🌙'.repeat(240)+'middle'.repeat(50)+'尾'.repeat(96);
  const turn=f.add(raw);
  f.add('  Reply with   spaces ',{author:'char',turn});
  await f.action({action:'summarize'});
  const id=f.add('Now');
  const summary=f.service.conversationSummary('A',id);
  assert.match(summary.review,/我的回顾/);
  assert.match(summary.review,/🌙{1}/u);
  assert.match(summary.review,/  Reply with   spaces /);
  assert.doesNotMatch(summary.review,/middle|Train journey 1|�/);
  const chat=chatContext(f.db,{role:'A',id},id,'Now',100,24000,summary.end);
  chat.summary=summary.text;
  chat.dialogueReview=summary.review;
  const build=()=>new ContextBuilder().build('private-chat',new LanguageScenes().get('private-chat','text'),
    {current:{id,text:'Now'},history:[],memories:[]},{input:24000,settings:{history:1},chat});
  assert.match(JSON.stringify(build().messages),/我的回顾/);
  chat.dialogueReview='oversized'.repeat(30000);
  const clipped=JSON.stringify(build().messages);
  assert.doesNotMatch(clipped,/oversized/);
  assert.match(clipped,/Earlier train journey/);
  assert.ok(summary.verify());
  f.configure({stage:{...options,dialogueReview:false}});
  assert.equal(summary.verify(),false);
  assert.equal(f.service.conversationSummary('A',id).review,undefined);
});
test('Approved summary precedes its raw suffix only, cannot leak to an earlier turn or survive withdrawal',async t=>{
  const f=setup(t),first=f.pair(1);
  await f.action({action:'summarize'});
  f.pair(2);f.pair(3);
  const id=f.add('Now');
  assert.equal(f.service.conversationSummary('A',first),undefined);
  const summary=f.service.conversationSummary('A',id);
  assert.ok(summary?.verify());
  const chat=chatContext(f.db,{role:'A',id},id,'Now',100,24000,summary.end);
  chat.summary=summary.text;
  const {messages,tokens}=new ContextBuilder().build('private-chat',new LanguageScenes().get('private-chat','text'),
    {current:{id,text:'Now'},history:[],memories:[]},{input:24000,settings:{history:1},chat});
  const text=messages.map(m=>m.content).join('\n');
  assert.match(text,/Earlier train journey[\s\S]*Train journey 2[\s\S]*Train journey 3/);
  assert.doesNotMatch(text,/Train journey 1/);
  assert.ok(tokens.history>0);
  f.db.prepare('UPDATE messages SET deleted=1 WHERE id=?').run(first);
  assert.equal(summary.verify(),false);
  assert.equal(f.service.conversationSummary('A',id),undefined);
});
test('Account recall never retrieves a seven-day quote independently',async t=>{
  const f=setup(t);
  f.add('My midnight train pass is called COBALT',{hours:12});
  const result=await f.recall('What was my midnight train pass called?');
  assert.doesNotMatch(result.text,/COBALT/);
});

for(const path of ['background','summary'])test('Pre-upgrade chat stays out of automatic memory '+path,async t=>{
  const f=setup(t);
  f.configure({read:true,retrieve:true});
  f.pair('before-upgrade');
  // A pre-upgrade database has timeline rows but no account source grants.
  f.db.exec('DELETE FROM memory_candidates; DELETE FROM memory_space_sources');
  const fresh=Array.from({length:5},(_,i)=>f.pair(i));
  if(path==='background'){
    await f.action({action:'spaceCheck',space:'private:A'});
    assert.deepEqual(f.packets,[fresh]);
    assert.ok(f.backgrounds[0].some(m=>m.text==='Recorded trip 0'));
    assert.doesNotMatch(JSON.stringify(f.backgrounds),/before-upgrade/);
  }else{
    await f.action({action:'summarize'});
    const state=JSON.parse(f.db.prepare("SELECT value FROM memory_stages WHERE role_id='A'").get().value);
    const ids=state.active.basis.messages.map(m=>m.id);
    assert.ok(fresh.every(id=>ids.includes(id)));
    assert.equal(ids.length,10);
  }
  assert.equal(f.db.prepare('SELECT count(*) n FROM chat_entries').get().n,12);
});
