import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {memoryFixture} from './memory-15-fixture.mjs';
import {sourceWindow} from '../dist/memory/source-window.js';

const local={organize:true,write:true,review:false};
const fact={title:'Cedar',content:'Cedar interview Thursday',domain:'event'};
const refusals=[
  '这件事不要跟别人说','这件事请别说出去','这件事请保密','不要对外透露',
  '先不要和其他人讲这件事','不许把这些事跟朋友说','這件事先別跟別人說','请你不要再把事情说出去了',
  'Please keep this conversation private for now.','Please keep this conversation private.',
  'Please keep what we discussed private until I decide.','I want this to be private for the time being.',
  'Please keep our chat strictly private until tomorrow.','Just between the two of us.',
  'Keep this to yourself please.','Please do not share these details.','Keep   this whole  conversation\nprivate for now.',
  'Do not record this.','我说的这件事不能记下来。',
  '请别把这件事讲给其他人听。','别把这件事说给其他人。','这事只告诉你一个人。','请别向别人提起我的事。',
  'Please do not ever tell anyone this.','I don’t want you to disclose this to anyone.',
  'I would rather you did not reveal this.','Keep the details of what I told you private this week.',
  'You can’t share this.','Please do not let anyone know.','Please keep this to ourselves.',
  '这件事先别往外说。','不要跟任何人透露。','这件事请守口如瓶。'
];
const controls=[
  'I work at a private school.','We had a private interview at Cedar Clinic.',
  'I take private lessons every week.','A friend of mine is a private tutor.',
  '我不想跟别人说话，今天特别累。','不能去面试，帮我记一下。','别忘了跟别人说谢谢。',
  '我特别想跟别人说说这件事。','I keep a journal of my private lessons.',
  'Keep track of my private school classes.','My appointment is in a private clinic.'
];
for(const phrase of [...refusals,...controls])
test('Extraction distinguishes ordinary descriptions and privacy requests: '+phrase.replace(/\s+/gu,' '),async t=>{
  const permitted=controls.includes(phrase);
  const sent=[];
  const f=memoryFixture(t,{extractor:{async extract(rows){sent.push(...rows.map(r=>r.id));return []}}});
  f.configure(local);
  const user=f.add(phrase+' '+fact.content);
  const reply=f.add(fact.content,{author:'char',turn:user});
  const other=f.add('An unrelated preference');
  const ids=permitted?[user,reply,other]:[other];
  assert.equal(f.writer.pending('A',true)[0].total,ids.length);
  assert.deepEqual(f.writer.pending('A').map(r=>r.id),ids);
  const job=f.writer.enqueue('A');
  await f.writer.execute('A',job);
  assert.deepEqual(sent,ids);
  assert.equal(f.writer.source('A',user).text,phrase+' '+fact.content);
  assert.equal(f.writer.source('A',reply,true)?.id,permitted?reply:undefined);
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_source_map WHERE role_id=?').get('A').n,ids.length);
});

for(const phrase of [...refusals,...controls])
test('Foreground tool and writer apply the same privacy request: '+phrase.replace(/\s+/gu,' '),async t=>{
  const permitted=controls.includes(phrase);
  const f=memoryFixture(t);
  f.configure(local);
  const text=phrase+' '+fact.content;
  const user=f.add(text,{hours:0});
  const old=f.remember('Cedar interview Tuesday');
  const {tool}=await f.recall(text,{current:user,tools:true});
  for(const name of ['remember_character_memory','update_character_memory','anchor_character_memory','write_character_letter'])
    assert.equal(tool.has(name),permitted,name);
  assert.ok(tool.has('forget_character_memory'));
  assert.ok(tool.has('recall_character_memory'));
  if(!permitted){
    assert.equal(tool.canCorrect(),false);
    await assert.rejects(tool.use({name:'remember_character_memory',arguments:fact},AbortSignal.timeout(5000)),e=>e.code==='memory_forbidden');
    assert.deepEqual(await f.writer.rememberFromChat('A',user,user,fact,()=>{},old),{status:'unavailable'});
  }
  assert.equal((await f.writer.rememberFromChat('A',user,user,fact,()=>{})).status,permitted?'saved':'unavailable');
  assert.equal(f.records.A.length,permitted?2:1);
  assert.equal(old.content,'Cedar interview Tuesday');
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_source_map WHERE message=?').get(user).n,Number(permitted));
});

for(const phrase of [refusals[0],refusals[1],refusals[8],refusals[13],refusals[14]])for(const author of ['char','assistant'])
test('Earlier protected evidence stays out of recall, summary sources, history and export: '+author+' '+phrase,async t=>{
  const f=memoryFixture(t);
  const user=f.add(phrase+' '+fact.content);
  const echo=f.add(fact.content,{turn:user,author});
  const ids=[user,echo];
  const before=await f.recall('Cedar interview');
  assert.doesNotMatch(before.text,/Thursday/);
  assert.ok(sourceWindow(f.writer,'A',{ids}).every(row=>row.reason&&!row.text));
  f.remember('Cedar interview Thursday from user',{sources:[user]});
  f.remember('Cedar interview Thursday from reply',{sources:[echo]});
  assert.deepEqual(f.service.modelRows('A',f.records.A),[]);
  assert.deepEqual((await f.action({action:'exportMemories'})).memories,[]);
  assert.doesNotMatch((await f.recall('Cedar interview',{tools:true})).text,/Thursday/);
  assert.equal(f.records.A.length,2);
});

function conversation(t,phrase,options){
  const f=memoryFixture(t,options);
  f.configure(local);
  f.db.exec("INSERT INTO imports(digest,summary,conversation_summary) VALUES('fixture','{}','{}')");
  const save=command=>f.repo.conversations.saveMessages('A',randomUUID(),command);
  const turnId=randomUUID(),createdAt=Date.now()-3600000;
  const user={id:'user',revision:1},reply={id:'reply',revision:1};
  const bubble=(id,text)=>({id,profile:{role:'A',author:'char',text,turnId,attemptId:randomUUID(),createdAt}});
  save({action:'append',messages:[{id:user.id,profile:{role:'A',author:'user',text:phrase,turnId,createdAt}}]});
  save({action:'append',source:user,messages:[bubble(reply.id,fact.content)]});
  const edit=(target,patch)=>{
    save({action:'edit',target:{...target},patch});
    target.revision++;
  };
  return {...f,save,user,reply,turnId,edit,bubble};
}

for(const phrase of ['别记住。','这件事请保密。','Please do not save this.','Keep this private.'])
test('Editing the parent does not authorize its earlier reply: '+phrase,async t=>{
  const sent=[];
  const f=conversation(t,phrase+fact.content,{extractor:{async extract(rows){sent.push(...rows.map(r=>r.id));return []}}});
  const {writer,user,reply,edit}=f;
  assert.deepEqual(writer.pending('A'),[]);
  edit(user,{reaction:'like'});
  assert.deepEqual(writer.pending('A'),[]);
  edit(user,{text:'改为在家休息。'});
  edit(user,{remembered:true});
  edit(reply,{aiReaction:'like'});
  assert.equal(writer.pending('A',true)[0].total,1);
  assert.deepEqual(writer.pending('A').map(r=>r.id),[user.id]);
  assert.equal(writer.source('A',reply.id,true),undefined);
  assert.equal(writer.source('A',reply.id).text,fact.content);
  assert.equal(sourceWindow(writer,'A',{ids:[reply.id]})[0].text,'');
  const sameTurn=f.add('Authorized independent reply',{role:'B',author:'char',turn:f.turnId});
  assert.deepEqual(writer.pending('B').map(r=>r.id),[sameTurn]);
  const job=writer.enqueue('A');
  await writer.execute('A',job);
  assert.deepEqual(sent,[user.id]);
  assert.doesNotMatch((await f.recall('Cedar interview')).text,/Thursday/);
  f.remember(fact.content,{sources:[reply.id]});
  assert.deepEqual(f.service.modelRows('A',f.records.A),[]);
  assert.deepEqual((await f.action({action:'exportMemories'})).memories,[]);
  assert.doesNotMatch((await f.recall('Cedar interview')).text,/Thursday/);
});

for(const mode of ['same','metadata','regenerate','new-id','same-copy','edit-again','rollback'])
test('Reply evidence follows the real parent edit and a distinct new attempt: '+mode,async t=>{
  const {writer,repo,save,user,reply,edit,bubble}=conversation(t,'Original appointment');
  if(mode==='same')edit(user,{text:'Original appointment'});
  else if(mode==='metadata'){
    edit(user,{reaction:'heart'});
    edit(user,{remembered:true});
    edit(reply,{aiReaction:'wave'});
  }else if(mode==='rollback'){
    assert.throws(()=>repo.transaction(()=>{
      save({action:'edit',target:user,patch:{text:'A different statement'}});
      throw Error('synthetic rollback');
    }),/synthetic rollback/);
  }else{
    edit(user,{text:'Revised appointment'});
    assert.equal(writer.source('A',reply.id,true),undefined);
    if(mode==='edit-again'){
      edit(user,{text:'Original appointment'});
      assert.equal(writer.source('A',reply.id,true),undefined);
      return;
    }
    const id=mode==='new-id'?'new':reply.id;
    const text=mode==='same-copy'?fact.content:'Different answer';
    save({action:'regenerate',source:user,replaces:[reply],messages:[bubble(id,text)]});
    assert.equal(writer.source('A',id,true)?.text,mode==='same-copy'?undefined:text);
    return;
  }
  assert.deepEqual(writer.pending('A').map(r=>r.id),[user.id,reply.id]);
});

for(const point of ['queued','extracting','review','written','manual'])
test('Editing the parent after the scheduling boundary: '+point,async t=>{
  const f=conversation(t,'Appointment reminder',{extractor:{async extract(rows){
    assert.deepEqual(rows.map(r=>r.id),[f.reply.id]);
    if(point==='extracting')f.edit(f.user,{text:'I changed the appointment.'});
    return [{...fact,importance:7,sources:[f.reply.id]}];
  }}});
  f.configure({review:point==='review'});
  f.db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('A','prior','auto','done',0)").run();
  f.db.prepare("INSERT INTO memory_source_map VALUES('A','prior',?,1)").run(f.user.id);
  const job=f.writer.enqueue('A',point==='manual'?f.reply.id:undefined);
  if(['written','manual','review'].includes(point))await f.writer.execute('A',job);
  const held=point==='written'||point==='manual'?await f.recall('Cedar interview',{tools:true}):undefined;
  if(held)assert.equal(held.injected.length,1);
  if(point!=='extracting')f.edit(f.user,{text:'I changed the appointment.'});
  if(!held){
    await assert.rejects(f.writer.execute('A',job,point==='review'));
    assert.equal(f.db.prepare('SELECT state FROM memory_jobs WHERE id=?').get(job).state,'cancelled');
    assert.deepEqual(f.records.A,[]);
  }else{
    if(point==='manual')held.verify();
    else assert.throws(held.verify,e=>e.code==='memory_stale');
    assert.equal((await f.action({action:'exportMemories'})).memories.length,Number(point==='manual'));
    assert.equal((await f.recall('Cedar interview')).injected.length,Number(point==='manual'));
  }
});
