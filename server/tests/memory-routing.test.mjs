import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import vm from 'node:vm';
import {MemoryExtractor} from '../dist/memory/jobs.js';
import {memoryPromptsV1} from '../dist/prompts.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {accountClient} from '../dist/core/account-page.js';

const messages=[{id:'sample',revision:1,author:'user',text:'Synthetic message 🫖'}];
const scope=()=>({role:'A',job:randomUUID(),check:()=>true,signal:AbortSignal.timeout(5000)});
const settings=(label)=>({base:'https://'+label+'.example.test/v1/',key:'synthetic-device-'+label,
  protocol:'openai-compatible',label,model:'model-'+label,parameters:{temperature:0,tokens:900}});
function create(t,file=':memory:',device=false){
  const db=new ConfigRepository(file,device);
  let closed=false;
  const close=()=>{if(!closed){db.close();closed=true}};
  t.after(close);
  const revision=()=>db.read().revision;
  const save=(name)=>{
    const config=settings(name);
    db.approve(config.base,revision());
    return db.save(config,revision());
  };
  const chat=save('chat'),organize=save('facts'),summary=save('summary');
  db.activate(chat,revision());
  const choose=(a=organize,b=summary)=>db.selectMemoryModels(revision(),{organize:a,summary:b});
  return {db,chat,organize,summary,choose,close,revision};
}

test('Legacy SQLite configuration gains optional task routes, survives restart, and never redirects an invalid route',async t=>{
  const temp=await mkdtemp(join(tmpdir(),'model-routes-'));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const path=join(temp,'configs.sqlite3');
  const {db,chat,organize,summary,choose,close,revision}=create(t,path);
  assert.equal(db.read().memoryModels,undefined);
  for(const scene of ['memory-organize','memory-summary'])assert.equal(db.snapshot(undefined,scene).id,chat);
  const before=revision();
  choose();
  assert.equal(db.snapshot().id,chat);
  assert.equal(db.snapshot(undefined,'memory-organize').id,organize);
  assert.equal(db.snapshot(undefined,'memory-summary').id,summary);
  assert.deepEqual(db.read().memoryModels,{organize,summary});
  assert.doesNotMatch(JSON.stringify(db.read()),/synthetic-device/);
  assert.throws(()=>db.selectMemoryModels(before,{organize:summary,summary:null}));
  assert.throws(()=>choose(chat,randomUUID()));
  assert.equal(db.snapshot(undefined,'memory-organize').id,organize);
  close();
  const again=new ConfigRepository(path);
  assert.equal(again.snapshot(undefined,'memory-summary').id,summary);
  again.remove(summary,again.read().revision);
  assert.equal(again.read().memoryModels.summary,null);
  assert.throws(()=>again.snapshot(undefined,'memory-summary'));
  again.revoke(settings('facts').base,again.read().revision);
  assert.throws(()=>again.snapshot(undefined,'memory-organize'));
  assert.equal(again.snapshot().id,chat);
  again.selectMemoryModels(again.read().revision,{organize:null,summary:null});
  assert.equal(again.snapshot(undefined,'memory-summary').id,chat);
  assert.equal(again.snapshot(undefined,'memory-organize').id,chat);
  again.close();
  const legacy=new DatabaseSync(path);
  legacy.exec('DROP TABLE memory_model_routes');
  legacy.close();
  const old=new ConfigRepository(path);
  try{assert.equal(old.snapshot(undefined,'memory-organize').id,chat);assert.equal(old.read().memoryModels,undefined);}
  finally{old.close()}
});

test('Each request uses one model snapshot. A change while extraction is in flight affects only future calls and charges',async t=>{
  const {db,choose,chat,summary}=create(t);
  const bill=db.enableBill(()=>'Example role');
  choose();
  const calls=[],started=Promise.withResolvers(),finish=Promise.withResolvers();
  const extractor=new MemoryExtractor(db,async(url,init)=>{
    init.beforeSend();
    const body=JSON.parse(init.body);
    calls.push({model:body.model,host:new URL(url).hostname});
    assert.equal(body.messages[1].role,'user');
    assert.match(body.messages[1].content,/Synthetic message 🫖/);
    assert.doesNotMatch(body.messages[0].content,/Synthetic message|🫖/);
    if(body.model==='model-summary')assert.match(body.messages[0].content,/distinguish the people involved/i);
    if(calls.length===1){started.resolve();await finish.promise}
    const summaryPrompt=memoryPromptsV1.continuity+memoryPromptsV1.summarize;
    assert.equal(body.messages[0].content===summaryPrompt,body.model==='model-summary');
    const content=body.messages[0].content===summaryPrompt?'{"sections":[],"events":[]}':'[]';
    return Response.json({choices:[{message:{content}}],usage:{prompt_tokens:5,completion_tokens:2,total_tokens:7}});
  });
  const run=extractor.extract(messages,scope());
  await Promise.race([started.promise,run]);
  choose(chat,summary);
  finish.resolve();
  await run;
  await extractor.extract(messages,scope());
  await extractor.summarize({columns:['Focus'],messages},scope());
  assert.deepEqual(calls.map(c=>c.model),['model-facts','model-chat','model-summary']);
  assert.deepEqual(calls.map(c=>c.host),['facts.example.test','chat.example.test','summary.example.test']);
  assert.deepEqual(bill.list().map(r=>r.scene+'/'+r.model+'/'+r.usage.total).sort(),[
    'memory-organize/model-chat/7','memory-organize/model-facts/7','memory-summary/model-summary/7']);
  assert.doesNotMatch(JSON.stringify(bill.list()),/synthetic-device|Synthetic message|🫖/);
});

test('Device-only routes require a matching credential on that request and do not borrow an active or previous key',async t=>{
  const {db,choose,organize,chat}=create(t,':memory:',true);
  choose();
  const key=(id,name)=>{const {key,base,protocol}=settings(name);return {id,key,base,protocol}};
  const extractor=new MemoryExtractor(db);
  await db.device.run([key(chat,'chat')],async()=>{
    assert.equal(extractor.ready('memory-organize'),false);
    assert.throws(()=>db.snapshot(undefined,'memory-organize'));
    assert.equal(db.snapshot().id,chat);
  });
  await db.device.run([key(organize,'facts')],async()=>{
    assert.equal(extractor.ready('memory-organize'),true);
    assert.equal(extractor.ready('memory-summary'),false);
    assert.equal(db.snapshot(undefined,'memory-organize').key,settings('facts').key);
    assert.throws(()=>db.snapshot());
  });
  assert.throws(()=>db.snapshot(undefined,'memory-organize'));
});
test('A managed grant bound to the active model cannot be reused for an independent model',t=>{
  const {db,choose,organize,chat}=create(t);
  choose(organize,chat);
  const extractor=new MemoryExtractor(db,undefined,{grant:()=>true});
  assert.equal(extractor.ready('memory-summary'),true);
  assert.equal(extractor.ready('memory-organize'),false);
});
test('Account device forwards only the requested task credential and never attaches provider keys to memory files',async t=>{
  const {db,chat,organize,summary,choose}=create(t);
  choose();
  const list=db.read(),vault={active:[chat]};
  for(const r of list.configs)vault[r.id]={id:r.id,base:r.base,protocol:r.protocol,key:settings(r.label).key};
  let storage=JSON.stringify(vault);
  const seen=[];
  const origin='https://phone.example.test';
  const window={addEventListener(){},fetch:async(path,init)=>{
    const encoded=init.headers.get('X-SP-Device');
    seen.push(encoded?JSON.parse(atob(encoded)).map(r=>r.id):[]);
    return Response.json(path.endsWith('/settings')?list:{});
  }};
  const values={window,URL,location:{origin,href:origin+'/'},Headers,Response,AbortController,AbortSignal,btoa,atob,setInterval(){},setTimeout(){},
    localStorage:{getItem:()=>storage,setItem:(_k,v)=>{storage=v}},sessionStorage:{removeItem(){}},
    document:{querySelector:()=>({content:'synthetic'}),addEventListener(){}}};
  vm.runInNewContext(accountClient,values);
  const invoke=async(path,action)=>{await window.fetch('/api/v1/'+path,{method:'POST',body:JSON.stringify({operation:{action}})});return seen.at(-1)};
  await window.fetch('/api/v1/b2/settings',{method:'GET'});
  assert.deepEqual(await invoke('b2/private-chat'),[chat]);
  for(const action of ['spaceCheck','spaceClassify','continueHistory','startHistory','resumeHistory','retry'])
    assert.deepEqual(await invoke('business/memory/action',action),[organize]);
  assert.deepEqual(await invoke('business/memory/action','summarize'),[summary]);
  for(const action of ['rankPreview','indexBatch','search'])assert.deepEqual(await invoke('business/memory/action',action),[organize]);
  for(const action of ['view','spacePolicy','network','editChunk','run','breath','spaceQueue','toolRun'])assert.deepEqual(await invoke('business/memory/action',action),[]);
  assert.deepEqual(await invoke('b2/account-organize'),[organize,summary]);
  assert.deepEqual(await invoke('business/memory/bind'),[]);
  assert.deepEqual(await invoke('business/memory/transfer','importMemories'),[]);
  assert.deepEqual(await invoke('business/memory/action','readDocument'),[]);
  assert.deepEqual(await invoke('b2/settings-memory'),[]);
});
