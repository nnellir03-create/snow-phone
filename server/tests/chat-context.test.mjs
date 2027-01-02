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

test('Space Markdown travels intact as reference data and cannot displace the latest turn',()=>{
  const chat=candidate([entry('Recent','user'),entry('Answer')]);
  const spaceProfile='# 用户档案\n- 喜欢薄荷茶';
  const model=build({...chat,spaceProfile},2);
  assert.ok(model.messages.some(m=>m.role==='user'&&m.content.endsWith(spaceProfile)&&m.content.includes('reference data')));
  assert.ok(model.tokens.memory>0);
  const over=build({...chat,spaceProfile:'茶'.repeat(12000)},2);
  assert.equal(wire(over),wire(build(chat,2)));
});

test('Compact dialogue references keep quoted slots, authors, withdrawal eligibility and null positions',()=>{
  const archived=entry('归档「原文」');
  archived.ref={...archived.ref,archived:true,withdrawable:false};
  const chat=candidate([entry('First','user'),archived,{role:'assistant',text:'Call'},
    entry('Recent','user'),entry('Answer')],[archived.ref,ref('Outside','user')]);
  const result=build(chat,2);
  const index=result.messages.find(m=>m.content.startsWith('Message references in dialogue order'));
  const [legend,rows]=index.content.split('\n');
  assert.match(legend,/U=user.*C=character.*W=withdrawable character.*null/i);
  assert.deepEqual(JSON.parse(rows),['m6:U','m2:C',null,'m5:U','m4:W','m1:U']);
  assert.deepEqual([...result.chatRefs.values()].map(r=>r.id),['current',archived.text,'Outside','Answer','Recent','First']);
  assert.equal(wire(result).split(archived.text).length-1,1);
  assert.ok(result.messages.some(m=>m.content==='Quoted message (reference only)\n{"ref":"m2"}'));
});

test('Serialized references shrink without losing complete turns at a fixed budget',()=>{
  const chat=candidate(Array.from({length:200},(_,i)=>entry('Message '+i,i%2?'assistant':'user')));
  const full=build(chat,20);
  const index=full.messages.find(m=>m.content.startsWith('Message references in dialogue order'));
  assert.equal(full.chatRefs.size,41);
  assert.ok(Buffer.byteLength(JSON.stringify(index))<700,'previous 41-reference message was 1270 bytes');
  const tight=build(chat,100,4000);
  assert.ok(tight.chatRefs.size>=27);
  assert.equal((tight.chatRefs.size-1)%2,0);
  assert.ok(Object.values(tight.tokens).reduce((sum,v)=>sum+v,tight.framingEstimate)<=4000);
});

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

function fixture(t,extraArchive=()=>{},stage=true,earlier=true){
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
  if(earlier){
    put('start',0,'user','Earlier question',{},'r',true);
    put('end',1,'char','Earlier answer',{},'r',true);
  }
  put('removed',2,'user','Hidden text',{revoked:true},'r',true);
  put('system',3,'system','Diary notice',{},'r',true);
  put('other',4,'user','Wrong role',{},'other',true);
  extraArchive(put);
  if(stage)repo.conversations.stageAccountHistory('test');
  return {put,db,repo};
}
const source={role:'r',id:'now'};
for(const [label,ids,keyword] of [['duplicate',['a','a'],'带伞'],['implicit collision',['part-1'],'带伞'],
  ['across',['a','b'],'下雨\n记得'],['fallback',['a','b'],'带伞']]){
  test('archive search resolves the actual source • '+label,async t=>{
    const {resolveQuote}=await import('../dist/business/chat-actions.js');
    const text='今天下雨\n记得带伞';
    const {put,repo,db}=fixture(t,add=>add('old',5,'char',text,{bubbleParts:text.split('\n'),bubbleIds:ids},'r',true));
    put('now',8,'user','Now',{turnId:'turn'});
    const hits=repo.conversations.chatContext(source,'turn','Now',1).searchHistory({keyword});
    assert.equal(hits.length,1);
    const {ref}=hits[0];
    assert.equal(ref.bubbleId,label==='fallback'?'b':undefined);
    assert.equal(ref.preview,label==='fallback'?'记得带伞':text);
    assert.equal(resolveQuote(db,'r',ref),ref.preview);
  });
}
test('history transcript hits resolve to a stored message, never a synthetic third part',async t=>{
  const {resolveQuote}=await import('../dist/business/chat-actions.js');
  const {put,repo,db}=fixture(t);
  const text='First\nSecond\nSpoken answer';
  put('voice',7,'user',text,{kind:'voiceMessage',voiceCaption:'First\nSecond',bubbleParts:['First','Second'],bubbleIds:['a','b']});
  put('now',8,'user','Now',{turnId:'turn'});
  const chat=repo.conversations.chatContext(source,'turn','Now',1);
  const [{ref}]=chat.searchHistory({keyword:'Spoken'});
  assert.equal(resolveQuote(db,'r',ref),text);
  assert.equal(ref.bubbleId,undefined);
  assert.equal(ref.preview,text);
  assert.equal(chat.searchHistory({keyword:'Second'})[0].ref.bubbleId,'b');
});

test('private history search checks role, time, speaker, source order and invalidation beyond the window',t=>{
  const {put,repo,db}=fixture(t);
  put('match',9,'char','Blue Moon',{attemptId:'old-attempt'});
  put('wrong',10,'user','Blue Moon private',{},'other');
  put('withdrawn',11,'user','Blue Moon withdrawn',{revoked:true});
  put('queued',12,'user','first\nBlue Moon again',{bubbleParts:['first','Blue Moon again'],bubbleIds:['p1','p2']});
  put('recent',13,'user','Unrelated');
  put('now',14,'user','Now',{turnId:'turn'});
  put('future',15,'char','Blue Moon future');
  const read=()=>repo.conversations.chatContext(source,'turn','Now',1);
  const chat=read();
  assert.deepEqual(chat.history.map(row=>row.text),['Unrelated']);
  const hits=chat.searchHistory({keyword:'blue moon'});
  assert.deepEqual(hits.map(h=>[h.ref.id,h.ref.preview,h.ref.bubbleId,h.ref.attemptId,h.ref.withdrawable]),[
    ['queued','Blue Moon again','p2',undefined,false],['match','Blue Moon',undefined,'old-attempt',false]
  ]);
  assert.deepEqual(read().searchHistory({keyword:'Moon',sender:'character'}).map(h=>h.ref.id),['match']);
  assert.deepEqual(read().searchHistory({keyword:'Moon',from:10,until:13}).map(h=>h.ref.id),['queued']);
  assert.deepEqual(read().searchHistory({keyword:'Earlier',sender:'user'}).map(h=>h.ref.archived),[true]);
  assert.deepEqual(read().searchHistory({keyword:'Hidden text'}),[]);
  assert.deepEqual(read().searchHistory({keyword:'%'}),[]);
  assert.equal(chat.verify(),true);
  db.prepare("UPDATE messages SET revision=revision+1,payload=json_set(payload,'$.revoked',1) WHERE id='match'").run();
  assert.equal(chat.verify(),false);
  assert.deepEqual(read().searchHistory({keyword:'Moon',sender:'character'}),[]);
});

test('account history defaults to 52 requested complete rounds beyond 24000 bytes',t=>{
  const {put,repo}=fixture(t,undefined,true,false);
  for(let i=0;i<52;i++){
    put('q'+i,10+i*2,'user','Q'+i);
    put('a'+i,11+i*2,'char','A'+i+'x'.repeat(1000));
  }
  put('now',120,'user','Now',{turnId:'turn'});
  const chat=repo.conversations.chatContext(source,'turn','Now',52);
  assert.equal(chat.history.filter(m=>!m.withdrawn).length,104);
  const result=build(chat,52,Infinity);
  assert.equal(result.selection.includedTurns,52);
  assert.equal(result.selection.historyReason,'none');
  assert.ok(result.tokens.history>52000);
});

test('account history uses the same expanded input budget before assembly',t=>{
  // Exactly 50 eligible exchanges plus a notice. The next case includes a 51st.
  const {put,repo}=fixture(t,undefined,true,false);
  for(let i=0;i<50;i++){
    put('question'+i,10+i*2,'user','Q'+i);
    put('answer'+i,11+i*2,'char','A'+i+'y'.repeat(650));
  }
  put('now',120,'user','Now',{turnId:'turn'});
  const chat=repo.conversations.chatContext(source,'turn','Now',50,54000);
  assert.equal(chat.history.length,101);
  assert.equal(chat.history[0].withdrawn,true);
  assert.equal(chat.history.filter(m=>!m.withdrawn).length,100);
  const result=build(chat,50,54000);
  assert.equal(result.selection.includedTurns,50);
  assert.equal(result.selection.historyReason,'none');
  const smaller=repo.conversations.chatContext(source,'turn','Now',50,12000);
  assert.equal(build(smaller,50,12000).selection.historyReason,'budget');
  assert.ok(smaller.history.length<40);
});

test('older eligible account history is reported without sending its content or references',t=>{
  const {put,repo}=fixture(t);
  for(let i=0;i<50;i++){
    put('q'+i,10+i*2,'user','Q'+i);
    put('a'+i,11+i*2,'char','A'+i+'x'.repeat(650));
  }
  put('now',120,'user','Now',{turnId:'turn'});
  const read=(n,limit=54000)=>build(repo.conversations.chatContext(source,'turn','Now',n,limit),n,limit);
  const full=read(50);
  assert.equal(full.selection.includedTurns,50);
  assert.equal(full.selection.historyReason,'turn_limit');
  assert.doesNotMatch(wire(full),/Earlier question|Earlier answer/);
  assert.ok(![...full.chatRefs.values()].some(r=>r.id==='start'||r.id==='end'));
  assert.equal(read(51).selection.historyReason,'none');
  assert.equal(read(50,12000).selection.historyReason,'budget');
  assert.equal(read(0).selection.historyReason,'disabled');
});
test('withdrawn users delimit intact multi-bubble replies next to normal exchanges',t=>{
  const {put,repo}=fixture(t);
  put('gone',10,'user','Secret prior text',{revoked:true});
  put('one',11,'char','bubble1');
  put('two',12,'char','bubble2');
  put('now',13,'user','Now',{turnId:'turn'});
  const read=n=>build(repo.conversations.chatContext(source,'turn','Now',n),n);
  const one=read(1);
  assert.deepEqual(one.messages.slice(-3).map(m=>m.content),['bubble1','bubble2','Now']);
  assert.equal(one.selection.includedTurns,1);
  assert.deepEqual([...one.chatRefs.values()].map(r=>r.id),['now','two','one']);
  assert.match(wire(one),/Withdrawal notice/);
  assert.doesNotMatch(wire(one),/Secret prior text|Earlier answer/);
  const both=read(2);
  assert.equal(both.selection.includedTurns,2);
  assert.match(wire(both),/Earlier answer/);
  assert.doesNotMatch(wire(both),/Secret prior text/);
});
test('a withdrawn question and two visible bubbles form one exchange at either limit',t=>{
  const {put,repo}=fixture(t,undefined,true,false);
  put('gone',10,'user','Secret prior text',{revoked:true});
  put('one',11,'char','bubble1');
  put('two',12,'char','bubble2');
  put('now',13,'user','Now',{turnId:'turn'});
  for(const n of [1,2]){
    const b=build(repo.conversations.chatContext(source,'turn','Now',n),n);
    assert.equal(b.selection.includedTurns,1);
    assert.deepEqual(b.messages.slice(-3).map(m=>m.content),['bubble1','bubble2','Now']);
    assert.doesNotMatch(wire(b),/Secret prior text/);
  }
});

test('a standalone withdrawal never counts as an exchange',t=>{
  const {put,repo}=fixture(t,undefined,true,false);
  put('withdrawn',10,'user','Do not send',{revoked:true});
  put('now',11,'user','Now',{turnId:'turn'});
  const result=build(repo.conversations.chatContext(source,'turn','Now',2),2);
  assert.equal(result.selection.includedTurns,0);
  assert.equal(result.selection.availableTurns,0);
  assert.match(wire(result),/Withdrawal notice/);
  assert.deepEqual([...result.chatRefs.values()].map(r=>r.id),['now']);
  assert.doesNotMatch(wire(result),/Do not send/);
});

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
for(const mode of ['disabled','oversize','oversize-marked'])for(const longFirst of [true,false]){
  test('verified small memory survives '+mode+' history, long first='+longFirst,t=>{
    const {put,db,repo}=fixture(t);
    db.exec(`INSERT INTO app_records(id,ordinal,revision,payload,domain)
      VALUES('settings',0,1,'{"behavior0":true}','remaining-app')`);
    const large='L'.repeat(500),short='small',count=mode==='disabled'?0:1;
    put('large',10,'user',large,{remembered:true});
    put('short',11,'user',short,{remembered:true});
    if(mode!=='oversize-marked')put('later',12,'user','later question');
    put('answer',13,'char','x'.repeat(900));
    put('now',14,'user','Now',{turnId:'turn'});
    // A shorter base prompt leaves room for both marks. Preserve the original
    // tight-space case at the same 3072-byte cap with a synthetic profile.
    const run=(memories,persona={background:'P'.repeat(1100)})=>{
      const chat=repo.conversations.chatContext(source,'turn','Now',count,3072);
      assert.deepEqual(chat.localMemories(memories),memories);
      const result=new ContextBuilder().build('private-chat',scene,{current:{text:'Now'},history:[],memories,persona},
        {chat,input:3072,memoryReserve:1200,settings:{history:count}});
      assert.equal(chat.verify(),true);
      assert.equal(result.tokens.history,0);
      assert.equal(result.selection.historyReason,count?'budget':'disabled');
      assert.ok(Object.values(result.tokens).reduce((sum,n)=>sum+n,4)<=3072);
      return result;
    };
    const control=run([short]);
    assert.equal(control.tokens.memory,42);
    const result=run(longFirst?[large,short]:[short,large]);
    assert.equal(result.tokens.memory,42);
    assert.deepEqual(result.messages,control.messages);
    if(!count){
      const both=longFirst?[large,short]:[short,large];
      const saved=run(both,null).messages.find(message=>message.content.startsWith('Saved local memories'));
      assert.deepEqual(JSON.parse(saved.content.split('\n')[1]),both);
    }
  });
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
    assert.equal(result.selection.history,fits?'included':'budget');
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

test('transfer cards reach the dialogue with direction and original text, no ledger identifiers',t=>{
  const {put,repo}=fixture(t);
  put('card',5,'user','转账 · ¥1.00\n留着',{kind:'transfer',transferCents:100,transferId:'hidden-key'});
  put('return',6,'char','Transfer · ¥2.00',{kind:'transfer',transferCents:200});
  put('now',7,'user','Now',{turnId:'turn'});
  const result=wire(build(repo.conversations.chatContext(source,'turn','Now',1),1));
  assert.match(result,/User sent.*转账 · ¥1.00.*留着/);
  assert.match(result,/Character sent.*Transfer · ¥2.00/);
  assert.doesNotMatch(result,/hidden-key/);
});

test('an outgoing transfer note stored separately stays visible exactly once',t=>{
  const {put,repo}=fixture(t);
  put('card',5,'user','Transfer · ¥1.00\nFor lunch',{kind:'transfer',transferCents:100,transferNote:'For lunch'});
  put('return',6,'char','Transfer · ¥2.00',{kind:'transfer',transferCents:200,transferNote:'Take care'});
  put('now',7,'user','Now',{turnId:'turn'});
  const result=wire(build(repo.conversations.chatContext(source,'turn','Now',1),1));
  assert.equal(result.split('For lunch').length,2);
  assert.equal(result.split('Take care').length,2);
});

test('The dialogue index separates read-only user archives from earlier live user lines',()=>{
  const archived=entry('Past','user');
  archived.ref.archived=true;
  const result=build(candidate([archived,entry('Recent','user')]),2);
  const index=result.messages.find(m=>m.content.startsWith('Message references in dialogue order'));
  assert.match(index.content,/A=archived user/);
  assert.deepEqual(JSON.parse(index.content.split('\n')[1]),['m3:A','m2:U','m1:U']);
});

test('SQLite user bubbles remain separate in current and prior turns with stable action references',t=>{
  const {put,repo}=fixture(t,undefined,true,false);
  const prior=['First\nline','Second'],current=['Now','Now again'];
  put('bad',8,'user','Original',{bubbleParts:['Injected','Text']});
  put('q',9,'user',prior.join('\n'),{bubbleParts:prior});
  put('a',10,'char','Reply');
  put('now',11,'user',current.join('\n'),{turnId:'turn',bubbleParts:current});
  const text=current.join('\n');
  const chat=repo.conversations.chatContext(source,'turn',text,2);
  const result=new ContextBuilder().build('private-chat',scene,{current:{text},history:[]},
    {input:24000,settings:{history:2},chat});
  assert.deepEqual(result.messages.slice(-6).map(m=>m.content),['Original',...prior,'Reply',...current]);
  assert.equal(result.selection.includedTurns,2);
  const index=result.messages.find(m=>m.content.startsWith('Message references in dialogue order'));
  assert.deepEqual(JSON.parse(index.content.split('\n')[1]),[null,'m4:U','m3:U','m3:U','m2:W','m1:U','m1:U']);
  assert.equal(result.tokens.current,current.reduce((s,t)=>s+Buffer.byteLength(t)+12,0));
  assert.doesNotMatch(wire(result),/Injected/);
});

test('proactive contact keeps every user bubble of the latest configured turn',async t=>{
  const {put,db}=fixture(t,undefined,true,false);
  const {contactHistory}=await import('../dist/business/chat-context.js');
  const parts=['First\nline','Second'];
  put('older',8,'user','Older');
  put('q',9,'user',parts.join('\n'),{bubbleParts:parts});
  put('a',10,'char','Reply');
  assert.deepEqual(contactHistory(db,'r',1),[...parts.map(text=>({author:'user',text})),{author:'char',text:'Reply'}]);
  assert.deepEqual(contactHistory(db,'r',0),[]);
});

test('bubble metadata cannot alter text or expose part of an over-budget send',async t=>{
  const {contactBubbles,contactSources}=await import('../dist/business/chat-context.js');
  const {outreachContext}=await import('../dist/context.js');
  const parts=['x'.repeat(9000),'y'.repeat(8000)];
  const history=[...contactBubbles('user',parts),{author:'char',text:'Reply'}];
  assert.equal(outreachContext({history},'idle'),undefined);
  assert.deepEqual(contactSources(history),[{author:'user',text:parts.join('\n')},{author:'char',text:'Reply'}]);
  const built=new ContextBuilder().build('private-chat',scene,
    {current:{text:'source',bubbleParts:['forged','text']},history:[{role:'user',text:parts.join('\n'),bubbleParts:parts}]},
    {input:12000,settings:{history:1}});
  assert.equal(built.messages.at(-1).content,'source');
  assert.equal(built.tokens.history,0);
});

test('one proactive delivery keeps all bubbles and one recall source in a one-turn window',()=>{
  const chat=candidate(['First','Second\nline','Third'].map(text=>({...entry(text),deliveryId:'one'})));
  const result=build(chat,1);
  assert.deepEqual(result.messages.filter(m=>m.role==='assistant').map(m=>m.content),['First','Second\nline','Third']);
  assert.deepEqual([...result.dialogueSources.values()].map(m=>m.content),['First\nSecond\nline\nThird']);
});

test('model references identify separate source bubbles with identical text',()=>{
  const chat=candidate([{...entry('same\nsame','user'),bubbleParts:['same','same'],bubbleIds:['one','two']}]);
  const result=build(chat,1);
  assert.deepEqual([...result.chatRefs.values()].filter(r=>r.bubbleId).map(r=>r.bubbleId).sort(),['one','two']);
});

test('current bubble references map in dialogue order including identical text',()=>{
  const currentParts=['One','Same','Same'],currentIds=['one','two','three'];
  const chat={...candidate([]),currentParts,currentIds};
  const result=new ContextBuilder().build('private-chat',scene,{current:{id:'turn',text:currentParts.join('\n')},history:[]},
    {input:24000,settings:{history:1},chat});
  const index=result.messages.find(m=>m.content.startsWith('Message references in dialogue order'));
  const labels=JSON.parse(index.content.split('\n')[1]);
  assert.deepEqual(labels.map(label=>result.chatRefs.get(label.split(':')[0]).bubbleId),currentIds);
});
