import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {runToolTurns} from '../dist/b1/tool-turns.js';
import {MemoryWriter,MemoryScheduler} from '../dist/memory/jobs.js';
import {MemoryService} from '../dist/memory/service.js';
import {declinesMemoryRecording} from '../dist/core/tool-selection.js';

const item={title:'Trail',content:'Walk in the hills',domain:'event'};
const changed={...item,content:'Walk along the river'};
const denied={status:'unavailable'};
function fixture(t,extract=()=>assert.fail('No extra model call is allowed')){
  const root=mkdtempSync(join(tmpdir(),'ob-turn-'));
  const generation=randomUUID();
  const connect=initialize=>new ProfileRepository(join(root,'synthetic.sqlite3'),undefined,
    {generation,path:join(root,'history.sqlite3'),initialize});
  let repo=connect(true);
  let writer=new MemoryWriter(repo,{root},{extract});
  t.after(async()=>{await writer.shutdown();repo.close();rmSync(root,{recursive:true,force:true})});
  const db=writer.db,rows=[],sent=[];
  const ob={
    health:async()=>{},
    list:async()=>structuredClone(rows),
    get:async id=>structuredClone(rows.find(r=>r.id===id)),
    async hold(content,title,domain,importance,tag,guard){
      ob.before?.();
      guard();
      sent.push('hold');
      rows.push({id:'bucket',title,content,domain:[domain],importance,tags:[tag],
        created:'2026-01-01',archived:false,hidden:false,pinned:false,anchor:false});
      ob.after?.();
    },
    async update(id,fields,guard){
      ob.before?.();
      guard();
      sent.push('trace');
      Object.assign(rows.find(r=>r.id===id),fields);
      ob.after?.();
    }
  };
  writer.manager.run=async(role,job,fn)=>fn(ob);
  const sql=query=>repo.transaction(()=>db.exec(query));
  repo.transaction(()=>{
    db.prepare("INSERT INTO app_records(id,ordinal,revision,payload,domain) VALUES('settings',0,1,?,'remaining-app')")
      .run(JSON.stringify({behavior0:true,behavior1:true}));
    for(const [index,role] of ['a','b'].entries()){
      db.prepare("INSERT INTO profiles VALUES('char',?,?,1,'{}')").run(role,index);
      for(let n=0;n<4;n++){
        db.prepare('INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload) VALUES(?,?,?,1,?,?,?)')
          .run(role+n,role,n,n===3?'char':'user','turn'+n,JSON.stringify({text:'Question '+n}));
      }
    }
  });
  writer.initialize();
  const policy=patch=>repo.transaction(()=>db.prepare("UPDATE memory_settings SET value=? WHERE role_id='a'")
    .run(JSON.stringify({...writer.permissions('a').value,organize:true,...patch})));
  policy({});
  const remember=(n,value=item,previous,guard=()=>{})=>writer.rememberFromChat('a','turn'+n,'a'+n,value,guard,previous);
  const service=new MemoryService(writer),ref=service.bind('owner',randomUUID(),'a',Date.now()+60000,1);
  const view=()=>service.handle('owner',ref,{action:'view'});
  const setText=text=>repo.transaction(()=>db.prepare("UPDATE messages SET payload=json_set(payload,'$.text',?),revision=revision+1 WHERE id='a1'").run(text));
  async function reopen(){
    await writer.shutdown();
    repo.close();
    repo=connect(false);
    writer=new MemoryWriter(repo,{root},{extract});
    writer.manager.run=async(role,job,fn)=>fn(ob);
    writer.initialize();
    return writer;
  }
  return {writer,db,sql,ob,rows,sent,remember,policy,view,service,ref,setText,reopen};
}

test('Chat hold and trace reuse the native bucket, preserve original sources and are idempotent',async t=>{
  const {remember,view,rows,sent,writer,db}=fixture(t);
  assert.deepEqual(await remember(0),{status:'saved',id:'bucket'});
  assert.deepEqual(await remember(0),{status:'unchanged',id:'bucket'});
  assert.deepEqual(await remember(0,changed),denied);
  rows[0].anchor=true;
  const original=structuredClone(rows[0]);
  assert.deepEqual(await remember(1,changed,original),{status:'updated',id:'bucket'});
  assert.deepEqual(await remember(1,changed,original),{status:'unchanged',id:'bucket'});
  assert.deepEqual(sent,['hold','trace']);
  assert.deepEqual(rows,[{...original,content:changed.content}]);
  const [saved]=(await view()).items;
  assert.deepEqual(saved.sourceIds.sort(),['a0','a1']);
  assert.equal(saved.autoOrganizedAt,db.prepare("SELECT MAX(created) t FROM memory_jobs WHERE mode='auto' AND state='done'").get().t);
  assert.deepEqual(writer.pending('a').map(m=>m.id),['a2','a3']);
  assert.equal(db.prepare('SELECT count(*) n FROM memory_write_records').get().n,2);
});

test('Chat writes respect current permissions, source identity and cancellation at dispatch',async t=>{
  const {remember,writer,policy,sql,sent,ob}=fixture(t);
  for(const setting of [{write:false},{organize:false},{review:true}]){
    policy({write:true,review:false,...setting});
    assert.deepEqual(await remember(0),denied);
  }
  policy({write:true,review:false});
  assert.deepEqual(await writer.rememberFromChat('a','turn1','a0',item,()=>{}),denied);
  assert.deepEqual(await writer.rememberFromChat('a','turn0','b0',item,()=>{}),denied);
  assert.deepEqual(await remember(3),denied);
  let cancelled=false;
  ob.before=()=>{cancelled=true};
  assert.deepEqual(await remember(0,item,undefined,()=>{if(cancelled)throw Error('cancelled')}),denied);
  ob.before=()=>policy({write:false});
  assert.deepEqual(await remember(1),denied);
  policy({write:true});
  ob.before=()=>sql("UPDATE messages SET payload=json_set(payload,'$.revoked',json('true')) WHERE id='a2'");
  assert.deepEqual(await remember(2),denied);
  assert.deepEqual(sent,[]);
});

test('Chat trace requires a current visible native record and cannot silently change its domain',async t=>{
  const {remember,rows,policy,writer,sent,ob}=fixture(t);
  await remember(0);
  const row=structuredClone(rows[0]);
  policy({read:false});
  assert.deepEqual(await remember(1,changed,row),denied);
  policy({read:true});
  assert.deepEqual(await remember(1,{...changed,domain:'fact'},row),denied);
  for(const key of ['archived','hidden','pinned','anchor']){
    rows[0][key]=true;
    assert.deepEqual(await remember(1,changed,row),denied);
    rows[0][key]=false;
  }
  rows[0].hidden=true;
  assert.deepEqual(await remember(1),denied);
  rows[0].hidden=false;
  ob.before=()=>policy({read:false});
  assert.deepEqual(await remember(1,changed,row),denied);
  policy({read:true});
  ob.before=undefined;
  writer.repo.transaction(()=>writer.recordDecision('a',row,'local'));
  assert.deepEqual(await remember(2,changed,row),denied);
  assert.deepEqual(await remember(2),denied);
  assert.deepEqual(sent,['hold']);
});

test('Chat writes need a real read-back and never report an unconfirmed write as saved',async t=>{
  const {remember,ob,db,view,rows,sent}=fixture(t);
  ob.after=()=>{rows[0].content='Different text'};
  assert.deepEqual(await remember(0),denied);
  assert.deepEqual(await remember(0),denied);
  assert.deepEqual((await view()).items,[]);
  assert.deepEqual(sent,['hold']);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM memory_write_records').get().n,0);
});

test('An in-flight chat write reserves its source and reconciles an interrupted receipt without another hold',async t=>{
  const {remember,ob,writer,sent,sql,view}=fixture(t);
  let duringDispatch;
  ob.after=()=>{duringDispatch=writer.pending('a').map(m=>m.id)};
  sql("CREATE TEMP TRIGGER interrupt_chat_receipt BEFORE INSERT ON memory_write_records BEGIN SELECT RAISE(ABORT,'test interruption'); END");
  assert.deepEqual(await remember(0),denied);
  sql('DROP TRIGGER interrupt_chat_receipt');
  assert.deepEqual(duringDispatch,['a1','a2','a3']);
  assert.deepEqual((await view()).items,[]);
  assert.deepEqual(await remember(0,changed),denied);
  assert.deepEqual(await remember(0),{status:'saved',id:'bucket'});
  assert.deepEqual(sent,['hold']);
  assert.equal((await view()).items.length,1);
});

test('A lost trace reply is reconciled only against the exact original and resulting versions',async t=>{
  const {remember,ob,rows,sent,view}=fixture(t);
  await remember(0);
  const previous=structuredClone(rows[0]);
  ob.after=()=>{throw Error('lost response')};
  assert.deepEqual(await remember(1,changed,previous),denied);
  assert.deepEqual((await view()).items,[]);
  assert.deepEqual(await remember(1,changed,{...previous,anchor:true}),denied);
  assert.deepEqual(await remember(1,changed,previous),{status:'unchanged',id:'bucket'});
  assert.deepEqual(sent,['hold','trace']);
  assert.deepEqual((await view()).items[0].sourceIds.sort(),['a0','a1']);
});

for(const mode of ['automatic','explicit','wake'])test('Withdrawn chat evidence stays in memory management but out of '+mode+' recall',async t=>{
  const {writer,service,ref,remember,ob,rows,view,sql}=fixture(t);
  sql(`INSERT INTO imports(digest,summary,conversation_summary) VALUES('fixture','{}','{}');
    UPDATE messages SET payload=json_set(payload,'$.author','user','$.text','Walk in the hills') WHERE id='a0'`);
  assert.equal((await remember(0)).status,'saved');
  ob.search=async()=>structuredClone(rows);
  const signal=AbortSignal.timeout(5000),binding={...ref,message:'a1'};
  async function recall(){
    const attempt=randomUUID();
    if(mode==='wake'){
      const result=await service.wakeRecall('a','a1','Question 1',signal,()=>true);
      return {text:JSON.stringify(result.value),valid:result.valid};
    }
    if(mode==='explicit'){
      const session=service.openTools('owner',binding,'turn1',attempt);
      const result=await session.use({name:'recall_character_memory',arguments:{query:'hills'}},signal);
      return {text:JSON.stringify(result),valid:session.verify};
    }
    const built={messages:[{role:'user',content:'Question 1'}],tokens:{memory:0}};
    const valid=await service.recall('owner',binding,'turn1',attempt,'Question 1',built,signal);
    return {text:JSON.stringify(built.messages),valid};
  }
  const before=await recall();
  assert.match(before.text,/Walk in the hills/);
  const original=structuredClone(rows);
  writer.repo.conversations.saveMessages('a',randomUUID(),{action:'withdraw',targets:[{id:'a0',revision:1}]});
  assert.doesNotMatch((await recall()).text,/Walk in the hills/);
  if(mode==='wake')assert.equal(before.valid(),false);
  else assert.throws(before.valid,e=>e.code==='memory_stale');
  assert.deepEqual(rows,original);
  assert.equal((await view()).items[0].text,item.content);
});

test('Only explicitly linked memories are excluded, even when the extraction job has several sources',async t=>{
  const {writer,service,sql,rows,remember}=fixture(t);
  await remember(0);
  const copies=[{id:'independent',sources:['a1']},{id:'unknown',sources:[]},{id:'mixed',sources:['a0','a1']}];
  sql(`INSERT INTO memory_source_map SELECT role_id,job,'a1',1 FROM memory_source_map WHERE message='a0';
    UPDATE messages SET revision=revision+1,payload='{"revoked":true,"text":""}' WHERE id='a0'`);
  writer.repo.transaction(()=>{
    for(const {id,sources} of copies){
      const row={...rows[0],id};
      writer.db.prepare(`INSERT INTO memory_write_records SELECT role_id,job,?,?,?
        FROM memory_write_records WHERE role_id='a' AND bucket='bucket'`).run(id,id,JSON.stringify(sources));
      writer.recordDecision('a',row,'native');
      rows.push(row);
    }
  });
  assert.deepEqual(service.modelRows('a',rows).map(r=>r.id),['independent','unknown']);
});

test('Automatic recall can immediately correct its own current reference with two requests and a confirmed receipt',async t=>{
  const {service,ref,remember,ob,rows,sent,writer,policy}=fixture(t);
  await remember(0);
  let lookups=0;
  ob.search=async()=>{lookups++;return structuredClone(rows)};
  const signal=AbortSignal.timeout(4000);
  const open=async()=>{
    const binding={...ref,message:'a1'},turn='turn1',attempt=randomUUID();
    const session=service.openTools('owner',binding,turn,attempt);
    const built={messages:[{role:'user',content:'Question 1'}],tokens:{memory:0}};
    await service.recall('owner',binding,turn,attempt,'Question 1',built,signal,session.track);
    return {session,built};
  };
  for(const patch of [{review:true},{review:false,budget:1},{budget:1200,retrieve:false}]){
    policy(patch);
    const {session}=await open();
    assert.equal(session.canCorrect(),false);
  }
  policy({count:1,retrieve:true});
  lookups=0;
  const {session,built}=await open();
  assert.equal(session.canCorrect(),true);
  const source=JSON.parse(built.messages[0].content.split('\n').at(-1));
  const requests=[];
  const answer=await runToolTurns({url:new URL('https://fixture.invalid/v1'),model:'fixture',key:'synthetic',stream:false,signal,
    messages:built.messages,memoryReference:session.canCorrect(),transport:async(_url,req)=>{
      requests.push(JSON.parse(req.body));
      const update={id:'edit',type:'function',function:{name:'update_character_memory',
        arguments:JSON.stringify({ref:source.ref,title:changed.title,content:changed.content})}};
      return Response.json({choices:[requests.length===1?{message:{tool_calls:[update]},finish_reason:'tool_calls'}:
        {message:{content:'Updated.'},finish_reason:'stop'}]});
    }},session.definitions,async calls=>Promise.all(calls.map(async call=>({callId:call.callId,value:await session.use(call,signal)}))),
    ()=>{},{},session.available,new Set());
  assert.equal(answer,'Updated.');
  assert.equal(requests.length,2);
  assert.match(JSON.stringify(requests[0].tools),/update_character_memory/);
  assert.doesNotMatch(JSON.stringify(requests[0].tools),/forget_character_memory|anchor_character_memory|write_character_letter/);
  assert.match(JSON.stringify(requests[1]),/updated/);
  assert.equal(lookups,1);
  assert.deepEqual(sent,['hold','trace']);
  assert.equal(rows[0].content,changed.content);
  assert.equal(session.canCorrect(),false);
  assert.deepEqual(writer.pending('a').map(m=>m.id),['a2','a3']);
});

test('A full automatic recall budget avoids a redundant local search',async t=>{
  const {service,ref,remember,ob,rows,policy}=fixture(t);
  await remember(0);
  let reads=0;
  ob.search=async()=>{reads++;return structuredClone(rows)};
  policy({count:1});
  const binding={...ref,message:'a1'},signal=AbortSignal.timeout(4000),attempt=randomUUID();
  const session=service.openTools('owner',binding,'turn1',attempt);
  await service.recall('owner',binding,'turn1',attempt,'Question 1',{messages:[{role:'user',content:'test'}],tokens:{memory:0}},signal,session.track);
  const value=await session.use({name:'recall_character_memory',arguments:{query:'again'}},signal);
  assert.deepEqual(value.items,[]);
  assert.equal(reads,1);
});

for(const [name,minutes,count,interval,due] of [
  ['tiny idle batch',11,2,20,false],['idle threshold',11,5,20,true],['active conversation',2,5,20,false],
  ['maximum small-batch wait',31,1,20,true],['user message threshold',1,2,2,true],['explicit one-message interval',1,1,1,true]
])test('Memory scheduler honors '+name,async t=>{
  const requests=[];
  const {writer,sql,policy}=fixture(t,messages=>{requests.push(messages);return []});
  const stamp=Date.now()-minutes*60000;
  policy({interval,idle:10});
  sql("UPDATE messages SET deleted=1 WHERE role_id='a' AND ordinal>="+count);
  if(count===5)sql("INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload) VALUES('extra','a',4,1,'user','last','{\"text\":\"fifth\"}')");
  sql("UPDATE messages SET payload=json_set(payload,'$.createdAt',"+stamp+") WHERE role_id='a'");
  const scheduler=new MemoryScheduler(writer);
  await scheduler.tick(role=>role==='a');
  assert.equal(requests.length,due?1:0);
  if(due)assert.equal(requests[0].length,count);
  await scheduler.tick(role=>role==='a');
  assert.equal(requests.length,due?1:0);
});

test('An automatic batch consolidates equivalent facts and all verified sources before review',async t=>{
  const {db,writer,policy,sent}=fixture(t,()=>[
    {...item,importance:4,sources:['a0','a0']},{...item,importance:7,sources:['a1','a0']}]);
  policy({review:true});
  const job=writer.enqueue('a');
  await writer.execute('a',job);
  const row=db.prepare('SELECT state,candidates FROM memory_jobs WHERE id=?').get(job);
  assert.equal(row.state,'review');
  assert.deepEqual(JSON.parse(row.candidates),[{...item,importance:7,sources:['a0','a1']}]);
  assert.deepEqual(sent,[]);
});
test('Duplicate candidates cannot launder a source from another role',async t=>{
  const {db,writer,sent}=fixture(t,()=>[
    {...item,importance:4,sources:['a0']},{...item,importance:7,sources:['b1']}]);
  const job=writer.enqueue('a');
  await writer.execute('a',job).catch(()=>{});
  assert.equal(db.prepare('SELECT state FROM memory_jobs WHERE id=?').get(job).state,'failed');
  assert.deepEqual(sent,[]);
});

test('An optional chat candidate keeps the exact saved message for review and never runs a second extraction',async t=>{
  const {db,writer,service,ref,policy,sql,sent}=fixture(t);
  sql("UPDATE messages SET payload=json_set(payload,'$.text','I like green tea.') WHERE id='a1'");
  const open=()=>service.openTools('owner',{...ref,message:'a1'},'turn1',randomUUID());
  assert.equal(open().canSuggest(),false);
  policy({review:true});
  const session=open();
  assert.equal(session.canSuggest(),true);
  session.suggest('preference');
  open().suggest('preference');
  const jobs=db.prepare("SELECT * FROM memory_jobs WHERE role_id='a'").all();
  assert.equal(jobs.length,1);
  assert.equal(jobs[0].state,'review');
  const [item]=JSON.parse(jobs[0].candidates);
  assert.equal(item.content,'I like green tea.');
  assert.equal(item.domain,'preference');
  assert.deepEqual(item.sources,['a1']);
  assert.ok(!writer.pending('a').some(m=>m.id==='a1'));
  assert.deepEqual(sent,[]);
  await writer.execute('a',jobs[0].id,true);
  assert.deepEqual(sent,['hold']);
});
test('Automatic proposals reject changed grants, edited evidence, sensitive text and explicit refusals',async t=>{
  const {db,service,ref,policy,sql}=fixture(t);
  policy({review:true});
  const open=()=>service.openTools('owner',{...ref,message:'a1'},'turn1',randomUUID());
  for(const text of ['我喜欢茶，别记住','请把密码保密','I like http://example.test','I like 12345678','My name is test?']){
    sql("UPDATE messages SET payload=json_set(payload,'$.text','"+text+"'),revision=revision+1 WHERE id='a1'");
    assert.equal(open().canSuggest(),false);
  }
  sql("UPDATE messages SET payload=json_set(payload,'$.text','我喜欢清茶。'),revision=revision+1 WHERE id='a1'");
  const first=open();
  assert.equal(first.canSuggest(),true);
  sql("UPDATE messages SET revision=revision+1 WHERE id='a1'");
  assert.throws(()=>first.suggest('fact'));
  const next=open();
  policy({organize:false});
  assert.throws(()=>next.suggest('preference'));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM memory_jobs').get().n,0);
});

const retainedRefusals=[
  '我喜欢红茶，这条消息不能被系统保存。','我喜欢红茶，请不要做任何记录。','我喜欢红茶，请勿作记录。',
  '我喜欢红茶，这句话不能被记录。','I like tea. This must not be automatically saved.',
  'I like tea. This must not be saved automatically.'
];
test('A recording refusal survives subject and adverb positions within its clause',()=>{
  for(const negative of ['不能','请不要','不希望','禁止']){
    for(const subject of ['被系统','被你','让软件','由助手','由本地记忆系统自动','再']){
      for(const verb of ['保存','保留','记录','记下来','存入记忆','写进记忆','做任何记录','作记录','记','存']){
        const text='我喜欢红茶，这句话'+negative+subject+verb+'。';
        assert.equal(declinesMemoryRecording(text),true,text);
      }
    }
  }
  for(const negative of ['must not',"shouldn't",'cannot','may not','must never']){
    for(const adverbs of ['be','automatically be','be automatically','ever be permanently','be silently and automatically']){
      for(const verb of ['saved','kept','recorded','remembered','written down','logged','stored','retained']){
        const text='I like tea. My preference '+negative+' '+adverbs+' '+verb+'.';
        assert.equal(declinesMemoryRecording(text),true,text);
      }
    }
  }
  for(const text of ['我不能吃糖，请记住。','不能接受这件事。请保存这句。','我不能吃甜食；请记录我的偏好。',
    '别忘了记录我的偏好。','I can’t keep a plant alive.','I cannot remember the date.','I cannot swim. It was recorded yesterday.']){
    assert.equal(declinesMemoryRecording(text),false,text);
  }
});
for(const text of [...retainedRefusals,'我喜欢红茶，这句话不能保存到记忆里。','I like tea. This must not be saved.','我喜欢红茶，请勿记录。',
  '我喜欢茶，不可以保留这句话。','I like tea. Please do not remember this.','I like tea. This shouldn’t be kept.',
  '我喜欢红茶，这条消息不能存。','我喜欢红茶，这句别记。','我喜欢红茶，别把这条偏好存进长期记忆。',
  '我喜欢红茶，请不要再记了。','我喜欢红茶，我不希望这句话被记住。','我喜欢红茶，别记这件事。',
  'I like tea. I do not want you to remember this.',"I like tea. I don't want this to be stored.",
  'I like tea. Please don’t put this in memory.',"I like tea. I'd rather you didn't save that.",
  '我喜欢红茶，不要对刚才的话做任何记录。','我喜欢红茶，别往记忆里存。',
  'I like tea. I do not want you recording this.','I like tea. I prefer you not to remember this.',
  'I like tea. Please do not let this be saved.','I like tea. This must not be added to memory.',
  'I like tea. I do not want this in your memory.']){
  test('Explicit memory refusal prevents proposals and automatic recording: '+text,async t=>{
    const {db,service,writer,ref,policy,setText,remember}=fixture(t);
    policy({review:true});
    setText(text);
    const session=service.openTools('owner',{...ref,message:'a1'},'turn1',randomUUID());
    assert.equal(session.canSuggest(),false);
    session.suggest('preference');
    writer.suggestForReview('a',writer.source('a','a1'),'preference',()=>{});
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM memory_jobs").get().n,0);
    assert.ok(!writer.pending('a').some(row=>row.id==='a1'));
    assert.equal(writer.pending('a',true)[0].total,3);
    policy({review:false});
    const live=service.openTools('owner',{...ref,message:'a1'},'turn1',randomUUID());
    assert.equal(live.has('remember_character_memory'),false);
    assert.equal(live.has('update_character_memory'),false);
    assert.ok(live.has('forget_character_memory'));
    assert.deepEqual(await remember(1),denied);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM memory_write_records').get().n,0);
    assert.equal(writer.source('a','a1').text,text);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM memory_source_map WHERE message='a1'").get().n,0);
  });
}

test('Ordinary preferences still qualify for review without changing the source text',t=>{
  const {writer,service,ref,policy,setText}=fixture(t);
  policy({review:true});
  for(const text of ['我喜欢红茶。','我喜欢红茶，别忘了记录。',"I like tea. I can't remember its name."]){
    setText(text);
    assert.ok(service.openTools('owner',{...ref,message:'a1'},'turn1',randomUUID()).canSuggest(),text);
    assert.equal(writer.source('a','a1').text,text);
  }
});

for(const text of ['我喜欢红茶，我不能吃太多糖，请记住。',"I like tea. I can't keep a plant alive.",
  '我喜欢红茶，别忘了记住我的偏好。','I like tea. I cannot remember the brand.']){
  test('An unrelated negative leaves an ordinary preference eligible: '+text,async t=>{
    const {writer,service,ref,policy,setText,db}=fixture(t);
    setText(text);
    policy({review:true});
    const open=()=>service.openTools('owner',{...ref,message:'a1'},'turn1',randomUUID());
    assert.equal(writer.pending('a',true)[0].total,4);
    assert.equal(open().canSuggest(),true);
    open().suggest('preference');
    const row=db.prepare("SELECT state,candidates FROM memory_jobs WHERE role_id='a'").get();
    assert.equal(row.state,'review');
    assert.equal(JSON.parse(row.candidates)[0].content,text);
    const direct=fixture(t);
    direct.setText(text);
    assert.equal((await direct.remember(1)).status,'saved');
    assert.equal(direct.writer.source('a','a1').text,text);
  });
}
for(const text of [...retainedRefusals,'我喜欢红茶，这句别记。'])
test('Reopening a database filters declined sources before counting, resuming or extracting: '+text,async t=>{
  const texts=[];
  const {setText,writer,reopen,sql,sent}=fixture(t,rows=>{texts.push(...rows.map(r=>r.text));return []});
  setText(text);
  // Model an old pending job that predates the refusal filter.
  const revision=writer.source('a','a1').revision;
  sql("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('a','legacy','auto','pending',1);"+
    "INSERT INTO memory_source_map(role_id,job,message,revision) VALUES('a','legacy','a1',"+revision+")");
  const next=await reopen();
  assert.equal(next.pending('a',true)[0].total,3);
  await assert.rejects(next.execute('a','legacy'),/Source changed/);
  assert.equal(next.db.prepare("SELECT state FROM memory_jobs WHERE id='legacy'").get().state,'cancelled');
  assert.deepEqual(texts,[]);
  assert.equal(next.pending('a',true)[0].total,3);
  assert.deepEqual(next.pending('a').map(message=>message.id),['a0','a2','a3']);
  await next.execute('a',next.enqueue('a'));
  assert.deepEqual(texts,['Question 0','Question 2','Question 3']);
  assert.deepEqual(sent,[]);
  assert.equal(next.source('a','a1').text,text);
});
