import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {MemoryWriter} from '../dist/memory/jobs.js';
import {MemoryService} from '../dist/memory/service.js';
import {estimateText} from '../dist/context.js';

const hour=3600000;
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'midterm-'));
  const writer=new MemoryWriter(new ProfileRepository(join(root,'test.sqlite3')),{root},{extract:assert.fail});
  t.after(async()=>{
    await writer.shutdown();
    writer.repo.close();
    rmSync(root,{recursive:true,force:true,maxRetries:4});
  });
  const db=writer.db;
  db.exec(`INSERT INTO profiles VALUES('char','A',0,1,'{}'),('char','B',1,1,'{}');
    INSERT INTO app_records(id,ordinal,revision,payload,domain) VALUES('settings',0,1,'{"behavior0":true}','remaining-app')`);
  const rows=[];
  writer.manager.run=async(_role,_job,action)=>action({health:async()=>{},search:async()=>rows});
  const service=new MemoryService(writer);
  const ref={...service.bind('owner',randomUUID(),'A',Date.now()+60000,1),message:'current'};
  const defaults=writer.permissions('A').value;
  const policy=fields=>db.prepare("UPDATE memory_settings SET value=? WHERE role_id='A'").run(JSON.stringify({...defaults,...fields}));
  const add=(id,text,hours=72,author='user',turn=id,extra={},role='A')=>{
    db.prepare('INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload) VALUES(?,?,?,1,?,?,?)')
      .run(id,role,id==='current'?9999:++ordinal,author,turn,JSON.stringify({text,createdAt:Date.now()-hours*hour,...extra}));
  };
  let ordinal=0;
  let query='明天又要去医院了';
  add('current',query,0);
  const ask=text=>{
    query=text;
    db.prepare("UPDATE messages SET payload=json_set(payload,'$.text',?) WHERE id='current'").run(text);
  };
  function longTerm(id,content){
    const row={id,title:'Example',content,domain:['event'],tags:[],created:'2026-01-01'};
    writer.recordDecision('A',row,'native');
    db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('A',?,'auto','done',1)").run(id);
    db.prepare("INSERT INTO memory_write_records VALUES('A',?,?,?,'[]')").run(id,id,id);
    rows.push(row);
  }
  async function recall({recent=[],tools=false,used=0,framingEstimate=0}={}){
    const attempt=randomUUID(),messages=[...recent,query].map(content=>({role:'user',content}));
    const ctx={messages,tokens:{memory:0,history:used},framingEstimate};
    const session=tools?service.openTools('owner',ref,'current',attempt):undefined;
    const validate=await service.recall('owner',ref,'current',attempt,query,ctx,AbortSignal.timeout(5000),
      session?.track,{recent});
    const log=db.prepare('SELECT injected FROM memory_recall_logs WHERE attempt=?').get(attempt).injected;
    const added=messages.slice(recent.length,-1);
    assert.equal(messages.at(-1).content,query);
    assert.equal(ctx.tokens.memory,added.reduce((n,m)=>n+estimateText(m.content),0));
    return {text:added.map(m=>m.content).join('\n'),verify:session?.verify??validate,session,log};
  }
  return {db,writer,add,policy,longTerm,recall,ask,service,ref};
}

test('private recall keeps both speakers, original wording, order and a separate read-only scope',async t=>{
  const {add,policy,recall}=fixture(t);
  policy({retrieve:false,organize:false,write:false});
  add('a','周五要去医院复查',144);
  add('b','  我陪你。🍀  ',143.9,'char','a');
  const {text,log,verify}=await recall();
  assert.match(text,/user.*周五要去医院复查.*assistant.*  我陪你。🍀  /s);
  assert.doesNotMatch(text,/"ref":/);
  assert.equal(log,'[]');
  verify();
});

test('filter archived, unavailable and sensitive sources before ranking',async t=>{
  const {db,add,recall}=fixture(t);
  add('valid','医院语音转写',70,'user','valid',{kind:'voiceMessage'});
  add('expired','医院 expired',169);
  add('future','医院 future',-1);
  add('foreign','医院 foreign',2,'user','foreign',{},'B');
  add('revoked','医院 revoked',1,'user','r',{revoked:true});
  add('file','医院 file',1,'user','file',{kind:'image'});
  add('declined','不要记住医院这件事',1);
  add('reply','医院 private',0.9,'char','declined');
  for(const id of ['removed','imported','replaced','review','rejected','hidden'])add(id,'医院 '+id,1);
  db.exec(`UPDATE messages SET deleted=1 WHERE id='removed';
    UPDATE messages SET source_ordinal=0 WHERE id='imported';
    UPDATE messages SET replaced_by_attempt='other' WHERE id='replaced';
    INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES
      ('A','review','auto','review',1),('A','rejected','auto','rejected',1),('A','hidden','auto','done',1);
    INSERT INTO memory_source_map VALUES('A','review','review',1),('A','rejected','rejected',1),('A','hidden','hidden',1);
    INSERT INTO memory_write_records VALUES('A','hidden','fingerprint','forgotten','["hidden"]')`);
  const {text}=await recall();
  assert.match(text,/医院语音转写/);
  assert.equal(text.match(/医院/g).length,1);
});

test('automatic and tool reads share limits, with no extra editable references',async t=>{
  const {policy,add,longTerm,recall}=fixture(t);
  policy({count:2});
  add('a','医院复查的预约在周五');
  longTerm('one','First long-term item');
  longTerm('two','Second long-term item');
  const {text,session,log}=await recall({tools:true});
  assert.match(text,/医院复查的预约在周五/);
  assert.match(text,/First long-term item/);
  assert.doesNotMatch(text,/Second long-term item/);
  assert.doesNotMatch(log,/医院/);
  const result=await session.use({name:'recall_character_memory',arguments:{query:'test'}},AbortSignal.timeout(3000));
  assert.deepEqual(result,{status:'unavailable',items:[]});
  const duplicate=await recall({recent:['医院复查的预约在周五']});
  assert.doesNotMatch(duplicate.text,/医院/);
  assert.match(duplicate.text,/Second long-term item/);
});

test('a private or revoked user turn cannot resurface via the character response',async t=>{
  const {db,add,policy,recall}=fixture(t);
  policy({count:1});
  add('a','我明天去三号诊室');
  add('b','医院复查是三号诊室。',71,'char','a');
  const result=await recall({tools:true});
  assert.match(result.text,/医院复查/);
  db.exec("UPDATE messages SET revision=revision+1,payload=json_set(payload,'$.text','别记住这件事') WHERE id='a'");
  assert.throws(result.verify,/memory_stale/);
  assert.equal((await recall()).text,'');
  db.exec("UPDATE messages SET payload=json_set(payload,'$.revoked',1) WHERE id='a'");
  assert.equal((await recall()).text,'');
  db.exec("UPDATE messages SET deleted=1 WHERE id='a'");
  assert.equal((await recall()).text,'');
});

test('distinguish ordinary negatives from a request for privacy',async t=>{
  const {add,ask,recall}=fixture(t);
  add('a','我特别紧张，医院复查安排在周五。');
  for(const text of ['我不记得那家医院叫什么了？','我不想去医院复查了']){
    ask(text);
    assert.match((await recall()).text,/安排在周五/);
  }
  ask('这次医院复查不要记住');
  assert.equal((await recall()).text,'');
});

test('40 percent cap and actual context space omit complete items without trimming',async t=>{
  const {add,policy,recall}=fixture(t);
  add('a','医院复查'+'x'.repeat(480));
  assert.equal((await recall()).text,'');
  policy({budget:2500});
  assert.match((await recall()).text,/x{480}/);
  assert.equal((await recall({used:23990})).text,'');
});

test('a new manual OB hit must not repeat the midterm excerpt or consume a second slot',async t=>{
  const {add,longTerm,recall}=fixture(t);
  const text='医院预约是周三';
  add('a',text);
  const {session}=await recall({tools:true});
  longTerm('old',text);
  longTerm('other','Follow-up plan');
  const result=await session.use({name:'recall_character_memory',arguments:{query:'医院'}},AbortSignal.timeout(3000));
  assert.deepEqual(result.items.map(item=>item.content),['Follow-up plan']);
});

test('automatic OB duplicates retain their existing receipt and correction reference',async t=>{
  const {add,db,longTerm,policy,recall}=fixture(t);
  db.exec(`UPDATE app_records SET payload='{"behavior0":true,"behavior1":true}'`);
  policy({organize:true,write:true,review:false,retrieve:true});
  const text='医院预约是周三';
  add('a',text);
  longTerm('old',text);
  const result=await recall({tools:true});
  assert.equal(result.text.split(text).length-1,1);
  assert.equal(result.session.canCorrect(),true);
  assert.equal(JSON.parse(result.log)[0].text,text);
});

test('local lookup failure leaves the existing recall path intact',async t=>{
  const {db,longTerm,recall}=fixture(t);
  longTerm('kept','Unaffected long-term item');
  const prepare=db.prepare.bind(db);
  t.mock.method(db,'prepare',sql=>{
    if(sql.includes('turn_id AS turn,author,created_at AS createdAt'))throw Error('Synthetic lookup error');
    return prepare(sql);
  });
  assert.match((await recall()).text,/Unaffected long-term item/);
});

for(const tools of [true,false]){
  test('a parent outside seven days still controls its in-window echo, tools='+tools,async t=>{
    const {db,add,recall}=fixture(t);
    add('a','周五有预约',168.02);
    add('b','医院复查在周五',167,'char','a');
    const result=await recall({tools});
    assert.match(result.text,/医院复查/);
    assert.doesNotMatch(result.text,/有预约/);
    db.exec("UPDATE messages SET revision=2,payload=json_set(payload,'$.revoked',1) WHERE id='a'");
    assert.throws(result.verify,/memory_stale/);
    assert.equal((await recall()).text,'');
    db.exec("UPDATE messages SET revision=3,payload=json_set(payload,'$.revoked',0,'$.text','请不要记录这件事') WHERE id='a'");
    assert.equal((await recall()).text,'');
  });
  test('non-selected reply entering review blocks the entire turn, tools='+tools,async t=>{
    const {db,policy,add,recall}=fixture(t);
    policy({count:1});
    add('a','医院复查约在周五');
    add('b','好的',70,'char','a');
    const result=await recall({tools});
    assert.match(result.text,/医院复查/);
    db.exec("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('A','j','auto','review',1);INSERT INTO memory_source_map VALUES('A','j','b',1)");
    assert.equal((await recall()).text,'');
    assert.throws(result.verify,/memory_stale/);
  });
}
for(const [old,current] of [['别记医院的事，周三去三号诊室。','医院预约是什么时候？'],
  ['Don’t tell anyone about my hospital appointment.','How was the hospital appointment?']]){
  test('private statements stay out of recall '+current,async t=>{
    const {add,ask,recall}=fixture(t);
    add('a',old);
    ask(current);
    assert.equal((await recall()).text,'');
  });
}
for(const count of [1,6])test('character echoes cannot shadow an editable long-term source, count='+count,async t=>{
  const {add,db,longTerm,policy,recall}=fixture(t);
  db.exec(`UPDATE app_records SET payload='{"behavior0":true,"behavior1":true}'`);
  policy({count,organize:true,write:true,review:false,retrieve:true});
  const text='医院预约是周三';
  add('a',text);
  add('b',count===1?'医院那天记得带卡。':'我记得，'+text+'。',71,'char','a');
  add('c','医院停车位在南门',48);
  longTerm('old',text);
  const result=await recall({tools:true});
  assert.equal(result.session.canCorrect(),true);
  assert.equal(JSON.parse(result.log)[0].text,text);
  assert.equal(result.text.split(text).length-1,1);
});

for(const gap of [1,2,3,4])test('preserve correction when framing excludes the first candidate by '+gap+' bytes',async t=>{
  const {add,db,longTerm,policy,recall}=fixture(t);
  db.exec(`UPDATE app_records SET payload='{"behavior0":true,"behavior1":true}'`);
  policy({count:1,organize:true,write:true,review:false,retrieve:true});
  longTerm('first','x'.repeat(160));
  const cost=estimateText((await recall({tools:true})).text);
  const text='医院预约是周三';
  longTerm('old',text);
  add('a',text);
  add('c','医院停车位在南门',48);
  const result=await recall({tools:true,framingEstimate:4,used:24000-4-cost+gap});
  assert.equal(result.session.canCorrect(),true);
  assert.equal(JSON.parse(result.log)[0].text,text);
});

for(const tools of [true,false])test('recheck selected versions and settings before send, tools='+tools,async t=>{
  const {db,add,policy,recall}=fixture(t);
  add('a','周五要去医院复查');
  const first=await recall({tools});
  first.verify();
  db.exec("UPDATE messages SET revision=revision+1 WHERE id='a'");
  assert.throws(first.verify,/memory_stale/);
  const second=await recall({tools});
  policy({read:false});
  assert.throws(second.verify,/memory_stale/);
  assert.equal((await recall()).text,'');
  policy({});
  db.exec("UPDATE app_records SET payload='{}' WHERE id='settings'");
  assert.equal((await recall()).text,'');
});

test('turn inspection shows recalled dialogue without copying it into logs or exposing later edits',async t=>{
  const {db,add,recall,service,ref}=fixture(t);
  add('early','周五要去医院复查',144);
  const {text,log}=await recall();
  assert.match(text,/周五要去医院复查/);
  assert.equal(log,'[]');
  add('reply','Okay',0,'char','current');
  db.exec("UPDATE messages SET attempt_id=(SELECT attempt FROM memory_recall_logs) WHERE id='reply'");
  const read=()=>service.handle('owner',ref,{action:'turn',message:'reply'});
  assert.equal((await read()).items[0]?.text,'周五要去医院复查');
  db.exec("UPDATE messages SET revision=revision+1 WHERE id='early'");
  assert.equal((await read()).items.length,0);
});

test('turn inspection rechecks the parent even when only its answer fit the recall budget',async t=>{
  const {db,add,policy,recall,service,ref}=fixture(t);
  policy({count:1});
  add('parent','周五安排',60);
  add('child','周五要去医院复查',59,'char','parent');
  const {text}=await recall();
  assert.match(text,/周五要去医院复查/);
  add('reply','Okay',0,'char','current');
  db.exec("UPDATE messages SET attempt_id=(SELECT attempt FROM memory_recall_logs) WHERE id='reply'");
  const read=()=>service.handle('owner',ref,{action:'turn',message:'reply'});
  assert.equal((await read()).items[0]?.text,'周五要去医院复查');
  db.exec("UPDATE messages SET deleted=1 WHERE id='parent'");
  assert.deepEqual((await read()).items,[]);
});

test('inspection expires the recalled message at the seven-day boundary',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const {db,add,recall,service,ref}=fixture(t);
  add('early','周五要去医院复查',168-1/3600);
  await recall();
  add('reply','Okay',0,'char','current');
  db.exec("UPDATE messages SET attempt_id=(SELECT attempt FROM memory_recall_logs) WHERE id='reply'");
  const read=()=>service.handle('owner',ref,{action:'turn',message:'reply'});
  assert.equal((await read()).items[0]?.text,'周五要去医院复查');
  t.mock.timers.tick(1001);
  assert.deepEqual((await read()).items,[]);
});
