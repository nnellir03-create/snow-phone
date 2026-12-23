import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {wakeSchema} from '../dist/business/wake-schema.js';
import {ContextBuilder,LanguageScenes} from '../dist/context.js';

const scene=new LanguageScenes().get('private-chat','text');
function build(chat,history,input=24000,memories=[]){
  return new ContextBuilder().build('private-chat',scene,{
    current:{id:'turn',text:'Now'},history:[{role:'assistant',text:'Unverified history'}],memories
  },{input,settings:{history},chat});
}
const ref=(id,author='char')=>({id,author,preview:id,revision:1,withdrawable:author==='char'});
const entry=(text,role='assistant')=>({role,text,ref:ref(text,role==='user'?'user':'char')});
const candidate=(history,quotes=[])=>({current:ref('current','user'),history,quotes});
const wire=result=>JSON.stringify(result.messages.filter(m=>m.role!=='system'));

test('Private chat selects complete turns across migration, marks withdrawals without counting or quoting them, and indexes only visible bubbles',()=>{
  const chat=candidate([entry('older','user'),entry('newest saved','user'),entry('first'),entry('second'),
    {role:'assistant',text:'',withdrawn:true},entry('live','user'),{role:'assistant',text:'phone call'}]);
  const result=build(chat,2,24000,['newest saved']);
  assert.doesNotMatch(wire(result),/Unverified history|older|Saved local memories/);
  assert.match(wire(result),/withdrawn/i);
  assert.deepEqual(result.messages.map(m=>m.content).filter(text=>['newest saved','first','second','live','phone call','Now'].includes(text)),
    ['newest saved','first','second','live','phone call','Now']);
  assert.deepEqual([...result.chatRefs.values()].map(r=>r.id),['current','live','second','first','newest saved']);
  const short=build(chat,1);
  assert.doesNotMatch(wire(short),/newest saved|first|second/);
  assert.deepEqual([...short.chatRefs.keys()],['m1','m2']);
  const zero=build(chat,0);
  assert.equal(zero.tokens.history,0);
  assert.deepEqual([...zero.chatRefs.keys()],['m1']);
  const budget=Object.values(short.tokens).reduce((sum,v)=>sum+v,4);
  const longer=build(candidate([entry('x'.repeat(6000),'user'),entry('partial bubble'),...chat.history.slice(-2)]),2,budget);
  assert.doesNotMatch(wire(longer),/partial bubble/);
  assert.ok(Object.values(longer.tokens).reduce((sum,v)=>sum+v,4)<=budget);
});

function fixture(t,extraArchive=()=>{},stage=true){
  const repo=new ProfileRepository(':memory:');
  t.after(()=>repo.close());
  const db=repo.db;
  db.exec(`INSERT INTO profiles(kind,id,ordinal,revision,payload) VALUES('char','r',0,1,'{}'),('char','other',1,1,'{}');
    INSERT INTO imports (digest,summary,conversation_summary,library_summary) VALUES('test','{}','{}','{}');`);
  const put=(id,ordinal,author,text,extra={},role='r',archive=false)=>{
    const payload={role,id,author,text,createdAt:ordinal,...extra};
    db.prepare('INSERT INTO messages (role_id,id,ordinal,author,revision,turn_id,attempt_id,source_ordinal,payload) VALUES(?,?,?,?,1,?,?,?,?)')
      .run(role,id,ordinal,author,payload.turnId??null,payload.attemptId??null,archive?ordinal:null,JSON.stringify(payload));
  };
  put('start',0,'user','Earlier question',{},'r',true);
  put('end',1,'char','Earlier answer',{},'r',true);
  put('removed',2,'user','Hidden text',{revoked:true},'r',true);
  put('system',3,'system','Diary notice',{},'r',true);
  put('other',4,'user','Wrong role',{},'other',true);
  extraArchive(put);
  if(stage)repo.conversations.stageAccountHistory('test');
  return {put,db,repo};
}
const source={role:'r',id:'now'};

test('Local SQLite history fills the private window and can be quoted without becoming an action source',t=>{
  const {put,repo}=fixture(t,undefined,false);
  const chat=repo.conversations;
  put('now',12,'user','Now',{turnId:'turn',quotes:[{id:'end'}]});
  const read=n=>chat.chatContext(source,'turn','Now',n);
  assert.deepEqual(read(1).history.filter(m=>m.ref).map(m=>m.text),['Earlier question','Earlier answer']);
  assert.equal(read(0).quotes[0]?.preview,'Earlier answer');
  assert.equal(read(0).quotes[0]?.withdrawable,false);
  assert.deepEqual(read(0).history,[]);
  assert.throws(()=>chat.chatContext({role:'r',id:'start'},'turn','Earlier question',1));
  assert.throws(()=>chat.saveMessages('r','withdraw-old',{action:'withdraw',targets:[{id:'start',revision:1}]}));
});

test('Read-only assistant archive messages can be quoted but never withdrawn',t=>{
  const {repo}=fixture(t,put=>put('old',6,'assistant','Archived assistant',{},'r',true));
  const quotes=[{id:'old',archived:true}];
  const messages=[{id:'new',profile:{author:'user',text:'Quote',turnId:'t',quotes}}];
  repo.conversations.saveMessages('r','send-quote',{action:'append',messages});
  assert.deepEqual(repo.conversations.get('r','new').profile.quotePreviews,['Archived assistant']);
  assert.throws(()=>repo.conversations.saveMessages('r','revoke-old',{action:'withdraw',targets:[{id:'old',revision:1}]}));
});

test('Private chat reads more than 100 live rows before reaching the archived tail, including calls and excluding future replies during regeneration',async t=>{
  const {chatContext}=await import('../dist/business/chat-context.js');
  const {put,db}=fixture(t);
  for(let i=0;i<115;i++)put('m'+i,10+i,'user','Message '+i);
  db.exec(`INSERT INTO call_sessions (id,role_id,ordinal,revision,payload) VALUES ('phone','r',1,1,'{}');
    INSERT INTO call_turns(call_id,id,ordinal,payload) VALUES
    ('phone','c1',1,'{"author":"user","text":"Call text","createdAt":55}'),
    ('phone','c2',2,'{"author":"user","text":"Future call","createdAt":2001}');`);
  put('now',1000,'user','Now',{turnId:'turn'});
  put('future',1001,'char','Future response');
  const result=build(chatContext(db,source,'turn','Now',117),117);
  assert.match(wire(result),/Earlier question/);
  assert.match(wire(result),/Earlier answer/);
  assert.doesNotMatch(wire(result),/Hidden text|Diary notice|Wrong role|Future call|Future response/);
  assert.equal(result.messages.filter(m=>/^Message [0-9]+$/.test(m.content)).length,115);
  assert.deepEqual(result.messages.map(m=>m.content).filter(v=>['Message 45','Call text','Message 46'].includes(v)),
    ['Message 45','Call text','Message 46']);
  const short=build(chatContext(db,source,'turn','Now',116),116);
  assert.doesNotMatch(wire(short),/Earlier question|Earlier answer/);
  for(const invalid of [[{...source,role:'other'},'turn','Now'],[source,'wrong','Now'],[source,'turn','changed']])
    assert.throws(()=>chatContext(db,...invalid,12));
});

test('Manual quotes use only matching, live targets or same-role archived originals with history disabled',async t=>{
  const {chatContext}=await import('../dist/business/chat-context.js');
  const {put,db}=fixture(t);
  put('prior',8,'char','Original quote',{attemptId:'first'});
  put('changed',9,'char','Regenerated text',{attemptId:'second'});
  put('now',10,'user','Now',{turnId:'turn',quotes:[
    {id:'prior',attemptId:'first'},{id:'end',archived:true},{id:'removed',archived:true},
    {id:'other',archived:true},{id:'changed',attemptId:'first'},{id:'later'}
  ]});
  put('later',11,'user','Later message');
  const context=chatContext(db,source,'turn','Now',0);
  assert.equal(context.verify(),true);
  const initial=build(context,0);
  assert.match(wire(initial),/Original quote/);
  assert.match(wire(initial),/Earlier answer/);
  assert.doesNotMatch(wire(initial),/Earlier question|Hidden text|Wrong role|Regenerated text|Later message/);
  assert.deepEqual([...initial.chatRefs.values()].map(r=>[r.id,r.withdrawable]),[['now',false],['prior',true],['end',false]]);
  assert.throws(()=>build(candidate([],[ref('x'.repeat(25000))]),0),error=>error.code==='chat_quotes_over_budget');
  const repeated=build(chatContext(db,source,'turn','Now',10),10);
  assert.equal(wire(repeated).match(/Original quote/g).length,1);
  assert.equal([...repeated.chatRefs.values()].filter(r=>r.id==='prior').length,1);
  db.exec("UPDATE messages SET revision=revision+1,payload=json_set(payload,'$.revoked',1) WHERE id='prior'");
  assert.equal(context.verify(),false);
  assert.doesNotMatch(wire(build(chatContext(db,source,'turn','Now',0),0)),/Original quote/);
});

test('Message reference costs follow their entire turn, even when history is longer than the remaining budget',()=>{
  const values=Array.from({length:200},(_,i)=>entry('history #'+i,'user'));
  const chat=candidate(values);
  for(const limit of [3000,4000,7200]){
    const result=build(chat,190,limit);
    const visible=result.messages.filter(m=>m.content.startsWith('history #')).map(m=>m.content);
    assert.deepEqual([...result.chatRefs.values()].map(r=>r.id),['current',...visible.reverse()]);
    assert.ok(Object.values(result.tokens).reduce((sum,v)=>sum+v,4)<=limit);
    assert.equal(result.chatRefs.get('m1').id,'current');
  }
});

test('The default private window respects memory validation and cannot promote an archived message to a memory source',async t=>{
  const {MemoryWriter}=await import('../dist/memory/jobs.js');
  const {MemoryService}=await import('../dist/memory/service.js');
  const {put,repo}=fixture(t);
  const writer=new MemoryWriter(repo,{}, {extract(){assert.fail('No extraction')}});
  writer.manager.run=async(_role,_job,fn)=>fn({health:async()=>{}});
  try{
    const service=new MemoryService(writer);
    put('new-user',10,'user','Live text');
    put('proactive',11,'char','Live greeting',{kind:'proactive'});
    put('now',12,'user','Now',{turnId:'turn'});
    const binding={...service.bind('owner','channel','r',Date.now()+60000,1),message:'now'};
    const input={current:{id:'turn',text:'Now'},history:[{role:'user',text:'Live text'}]};
    const prepare=data=>service.prepare('owner',binding,'turn',data);
    assert.throws(()=>prepare({...input,history:[{role:'assistant',text:'Earlier answer'}]}),e=>e.code==='memory_history_mismatch');
    assert.equal(prepare(input),'r');
    assert.equal(writer.source('r','end'),undefined);
    const withHistory=build(repo.conversations.chatContext(source,'turn','Now',undefined),undefined);
    assert.match(wire(withHistory),/Earlier answer/);
    assert.match(wire(withHistory),/Live greeting/);
    assert.equal(withHistory.chatRefs.get('m2').withdrawable,true);
    assert.deepEqual(input.history,[{role:'user',text:'Live text'}]);
    assert.equal(writer.source('r','end'),undefined);
    for(let i=0;i<scene.history;i++)put('new'+i,20+i,'user','Window '+i);
    const later={role:'r',id:'later'};
    put('later',99,'user','Now',{turnId:'later-turn'});
    const latest=build(repo.conversations.chatContext(later,'later-turn','Now',undefined),undefined);
    assert.equal(latest.messages.filter(m=>m.content.startsWith('Window ')).length,scene.history);
    assert.doesNotMatch(wire(latest),/Earlier answer|Live text|Live greeting/);
  }finally{await writer.shutdown();}
});

test('A quoted original and its history turn share the same byte budget without dropping other explicit quotes',()=>{
  const sample=original=>{
    const answer=entry(original);
    answer.ref={...answer.ref,id:'answer',archived:true,withdrawable:false};
    return candidate([entry('Question','user'),answer,entry('Follow up','user'),entry('Final answer')],
      [answer.ref,ref('Outside the window')]);
  };
  const cost=result=>Object.values(result.tokens).reduce((n,v)=>n+v,result.framingEstimate);
  const base=cost(build(sample('a'),2));
  for(const text of ['x'.repeat(10500),'\\'.repeat(12000)]){
    const exact=base+Buffer.byteLength(text)-1;
    const result=build(sample(text),2,exact,[text]);
    assert.equal(cost(result),exact);
    assert.deepEqual(result.messages.slice(-5).map(m=>m.content),['Question',text,'Follow up','Final answer','Now']);
    assert.equal(result.messages.filter(m=>m.content.includes(text)).length,1);
    assert.match(wire(result),/Outside the window/);
    assert.equal(result.chatRefs.get('m2').id,'answer');
    assert.equal(result.chatRefs.get('m3').id,'Outside the window');
  }
  const text='x'.repeat(10500);
  const short=build(sample(text),2,base+text.length-2);
  assert.doesNotMatch(wire(short),/Question/);
  assert.match(wire(short),/Outside the window/);
  assert.ok(short.messages.some(m=>m.content.startsWith('Quoted message')&&m.content.includes(text)));
  assert.throws(()=>build(sample('\\'.repeat(12000)),0),e=>e.code==='chat_quotes_over_budget');
});

test('Withdrawals immediately before the oldest selected turn stay visible without reading an earlier turn',t=>{
  const {put,repo}=fixture(t);
  put('live',10,'user','Last question');
  put('reply',11,'char','Last answer');
  put('now',12,'user','Now',{turnId:'turn'});
  const chat=history=>build(repo.conversations.chatContext(source,'turn','Now',history),history);
  const active=chat(1);
  assert.match(wire(active),/Withdrawal notice/);
  assert.doesNotMatch(wire(active),/Hidden text|Earlier answer|Earlier question/);
  assert.deepEqual([...active.chatRefs.values()].map(r=>r.id),['now','reply','live']);
  assert.doesNotMatch(wire(chat(0)),/Withdrawal notice|Last question|Last answer|Hidden text/);
});

function rememberedFixture(t){
  const {db,put,repo}=fixture(t);
  db.exec(wakeSchema);
  db.exec(`INSERT INTO app_records(id,ordinal,revision,payload,domain) VALUES('settings',0,1,'{"behavior0":true}','remaining-app');
    INSERT INTO wake_control VALUES ('r','{}');
    INSERT INTO wake_runs VALUES ('r','event-token','saved',0,'event','{"kind":"event"}');
    INSERT INTO call_sessions (id,role_id,ordinal,revision,payload) VALUES ('phone','r',1,1,'{}');
    INSERT INTO call_turns(call_id,id,ordinal,payload) VALUES
      ('phone','c1',1,'{"author":"user","text":"Saved call","createdAt":5,"remembered":true}'),
      ('phone','c2',2,'{"author":"user","text":"Later call","createdAt":31,"remembered":true}'),
      ('phone','c3',3,'{"author":"char","text":"Revoked call","createdAt":6,"remembered":true,"revoked":true}');`);
  const mark={remembered:true};
  put('saved',10,'user','Saved chat',mark);
  put('stale',11,'char','Stale text',{...mark,revoked:true});
  put('event',12,'char','Event text',mark);
  put('other-role',13,'user','Other contact',mark,'other');
  put('not-marked',14,'user','Ordinary message');
  put('private',15,'char','Not submitted',mark);
  put('deleted',16,'user','Deleted',mark);
  db.exec("UPDATE messages SET deleted=1 WHERE id='deleted'");
  put('now',30,'user','Now',{turnId:'turn'});
  put('later',31,'char','Later text',mark);
  return {db,repo,chat:()=>repo.conversations.chatContext(source,'turn','Now',0)};
}
test('Bound local memories intersect submitted text with persisted, marked, eligible sources even without a memory service',t=>{
  const {chat}=rememberedFixture(t);
  const result=build(chat(),0,24000,['Saved call','Saved chat','Stale text','Later call','Revoked call','Other contact',
    'Ordinary message','Deleted','Event text','Later text','Earlier answer','Unverified']);
  assert.deepEqual(result.messages.filter(m=>m.content.startsWith('Saved local memories')).map(m=>JSON.parse(m.content.split('\n')[1])),
    [['Saved call','Saved chat']]);
  assert.equal(build(chat(),0).tokens.memory,0);
  assert.equal(result.chatRefs.size,1);
});
for(const [reason,change] of [
  ['message withdrawn',"UPDATE messages SET revision=revision+1,payload=json_set(payload,'$.revoked',1) WHERE id='saved'"],
  ['unmarked',"UPDATE messages SET revision=revision+1,payload=json_remove(payload,'$.remembered') WHERE id='saved'"],
  ['call revoked',"UPDATE call_turns SET payload=json_set(payload,'$.revoked',1) WHERE id='c1'"],
  ['read disabled',"UPDATE app_records SET payload='{}' WHERE id='settings'"]
]){
  test('Bound local memory is rechecked before dispatch when '+reason,t=>{
    const {chat,db}=rememberedFixture(t);
    const context=chat();
    assert.ok(build(context,0,24000,['Saved chat','Saved call']).tokens.memory>0);
    assert.equal(context.verify(),true);
    db.exec("UPDATE messages SET revision=revision+1 WHERE id='private'");
    assert.equal(context.verify(),true);
    db.exec(change);
    assert.equal(context.verify(),false);
  });
}
test('Local memory cannot bypass character read permission or revive a disabled source',t=>{
  const {db,repo,chat}=rememberedFixture(t);
  repo.enableMemory();
  db.exec(`INSERT INTO memory_runtime_registry(role_id,space) VALUES ('r','synthetic');
    INSERT INTO memory_settings VALUES('r','{"read":true}');`);
  const context=chat();
  assert.ok(build(context,0,24000,['Saved chat']).tokens.memory>0);
  db.exec(`UPDATE memory_settings SET value='{"read":false}' WHERE role_id='r'`);
  assert.equal(context.verify(),false);
  assert.equal(build(chat(),0,24000,['Saved chat']).tokens.memory,0);
});

for(const [label,author,letter,fits] of [
  ['large but affordable question','user','x',true],
  ['over-budget question','user','长',false],
  ['over-budget first reply bubble','char','长',false]
]){
  test('Archived '+label+' keeps the turn boundary across the browser text limit',t=>{
    const original=letter.repeat(16001);
    const {put,repo}=fixture(t,append=>{
      if(author==='char')append('question',8,'user','Question before oversized answer',{},'r',true);
      append('large',9,author,original,{},'r',true);
      append('tail',10,'char','Final bubble',{},'r',true);
    });
    put('now',20,'user','Now',{turnId:'turn'});
    const chat=repo.conversations.chatContext(source,'turn','Now',1);
    const result=build(chat,1);
    assert.doesNotMatch(wire(result),/Earlier question|Earlier answer|Question before oversized answer/);
    assert.equal(result.messages.some(m=>m.content===original),fits);
    assert.equal(result.messages.some(m=>m.content==='Final bubble'),fits);
    assert.deepEqual([...result.chatRefs.values()].map(ref=>ref.id),fits?['now','tail','large']:['now']);
    assert.ok(Object.values(result.tokens).reduce((sum,v)=>sum+v,4)<=24000);
    put('live',21,'char','Live answer');
    put('after',22,'user','Now',{turnId:'next'});
    const later=build(repo.conversations.chatContext({role:'r',id:'after'},'next','Now',2),2,4000);
    assert.deepEqual(later.messages.slice(-3).map(m=>m.content),['Now','Live answer','Now']);
    assert.doesNotMatch(wire(later),/Earlier question|Earlier answer|Final bubble|Question before oversized answer/);
  });
}
