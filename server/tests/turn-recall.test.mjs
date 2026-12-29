import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ContextBuilder,LanguageScenes} from '../dist/context.js';
import {MemoryService} from '../dist/memory/service.js';
import {memoryFixture} from './memory-15-fixture.mjs';

function bubble(f,{message,attempt}){
  const reply=f.add('Okay',{author:'char',turn:message,hours:0});
  f.db.prepare('UPDATE messages SET attempt_id=? WHERE id=?').run(attempt,reply);
  return {action:'turn',message:reply};
}

test('Split chat replies show only the version actually recalled, without persisting note text',async t=>{
  const f=memoryFixture(t);
  const {material}=(await f.action({action:'writeNote',request:randomUUID(),title:'Window',content:'Greenhouse tea',
    category:1,folder:'Garden/Desk',tags:['猕猴桃']})).items[0];
  const turn=await f.recall('你记得猕猴桃吗？',{tools:true});
  assert.match(turn.text,/Greenhouse tea/);
  assert.doesNotMatch(JSON.stringify(turn.injected),/Window|Greenhouse tea/);
  const first=bubble(f,turn),second=bubble(f,turn);
  const expected=[{title:'Window',text:'Greenhouse tea'}];
  assert.deepEqual((await f.action(first)).items,expected);
  const fresh=new MemoryService(f.writer);
  const bind=role=>fresh.bind('owner',randomUUID(),role,Date.now()+60000,1);
  assert.deepEqual((await fresh.handle('owner',bind('A'),second)).items,expected);
  assert.deepEqual((await fresh.handle('owner',bind('B'),second)).items,[]);
  f.configure({retrieve:false});
  assert.deepEqual((await f.action(second)).items,[]);
  f.configure({retrieve:true});
  await f.action({action:'reviseNote',id:material.id,version:material.version,title:'Changed',
    content:'Other tea',category:1,folder:'',tags:[]});
  assert.deepEqual((await f.action(first)).items,[]);
});

test('Explicit tool reads expose only the delivered paragraph and respect later revocation',async t=>{
  const f=memoryFixture(t);
  const entry=(await f.action({action:'attachDocument',request:randomUUID(),title:'Fruit',folder:'Catalog',tags:[],
    authorized:true,content:'Tangerine field instructions\n\nAnother unrelated paragraph.'})).documents[0];
  const turn=await f.recall('Hi',{tools:true});
  assert.deepEqual(turn.injected,[]);
  const result=await turn.tool.use({name:'recall_character_memory',arguments:{query:'Tangerine'},callId:'read'},
    AbortSignal.timeout(1000));
  assert.deepEqual(result.items.map(i=>i.content),['Tangerine field instructions']);
  const reply=bubble(f,turn);
  assert.doesNotMatch(JSON.stringify(f.db.prepare('SELECT * FROM memory_recall_logs').all()),/Tangerine|Fruit/);
  assert.deepEqual((await f.action(reply)).items,[{title:'Fruit',text:'Tangerine field instructions'}]);
  await f.action({action:'documentAccess',id:entry.id,version:entry.version,authorized:false,confirm:true});
  assert.deepEqual((await f.action(reply)).items,[]);
});

test('Saved messages in the actual private request are inspectable until the saved source changes',async t=>{
  const f=memoryFixture(t);
  const text='A remembered sentence',call='A remembered call';
  f.db.exec(`INSERT INTO call_sessions (id,role_id,ordinal,revision,payload) VALUES ('phone','A',1,1,'{}');
    INSERT INTO call_turns(call_id,id,ordinal,payload) VALUES
      ('phone','c1',1,'{"author":"user","text":"A remembered call","createdAt":5,"remembered":true}')`);
  const saved=f.add(text,{hours:200,extra:{author:'user',remembered:true}});
  const message=f.add('Now',{hours:0,extra:{author:'user'}}),attempt=randomUUID();
  const chat=f.repo.conversations.chatContext({role:'A',id:message},message,'Now',0);
  const input={current:{id:message,text:'Now'},history:[],memories:[text,call,'Untrusted']};
  const request={...f.ref,message};
  f.service.prepare('owner',request,message,input);
  const context=new ContextBuilder().build('private-chat',new LanguageScenes().get('private-chat','text'),input,
    {input:24000,settings:{history:0},chat});
  assert.match(JSON.stringify(context.messages),/A remembered sentence/);
  assert.doesNotMatch(JSON.stringify(context.messages),/Untrusted/);
  await f.service.recall('owner',request,message,attempt,'Now',context,AbortSignal.timeout(5000),undefined,{recent:[]});
  const reply=bubble(f,{message,attempt});
  assert.doesNotMatch(JSON.stringify(f.db.prepare('SELECT * FROM memory_recall_logs').all()),/A remembered/);
  assert.deepEqual((await f.action(reply)).items.map(i=>i.text),[text,call]);
  f.configure({read:false});
  assert.deepEqual((await f.action(reply)).items,[]);
  f.configure({read:true});
  f.db.prepare('UPDATE messages SET revision=revision+1 WHERE id=?').run(saved);
  assert.deepEqual((await f.action(reply)).items.map(i=>i.text),[call]);
  f.db.exec("UPDATE call_turns SET payload=json_set(payload,'$.revoked',1) WHERE call_id='phone'");
  assert.deepEqual((await f.action(reply)).items,[]);
});

test('A real miss and a receipt without a verifiable live trace are distinct',async t=>{
  const f=memoryFixture(t);
  const reply=bubble(f,await f.recall('Hello'));
  assert.equal((await f.action(reply)).reason,'no_match');
  const fresh=new MemoryService(f.writer);
  const ref=fresh.bind('owner',randomUUID(),'A',Date.now()+60000,1);
  assert.equal((await fresh.handle('owner',ref,reply)).reason,'untraceable');
});
