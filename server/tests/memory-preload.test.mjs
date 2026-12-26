import assert from 'node:assert/strict';
import {test} from 'node:test';
import {memoryFixture} from './memory-15-fixture.mjs';
import {estimateText} from '../dist/context.js';
import {randomUUID} from 'node:crypto';
import {createB2} from '../dist/b2/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';
import {mock} from './sdk-provider.mjs';

const letter={title:'雨后的信',author:'A',content:'  夏天\r\nBring the umbrella.  ',date:'2026-08-11',locked:false,lock_type:'none'};
const signal=new AbortController().signal;
function setup(t){
  const f=memoryFixture(t);
  f.configure({organize:true,write:true,review:false,budget:3500,count:8});
  const calls=[];
  const run=f.writer.manager.run;
  f.writer.manager.run=(role,job,fn)=>run(role,job,ob=>fn({...ob,native:async input=>{
    calls.push([role,input]);
    return {letters:[{...letter,locked:true,content:'sealed'},letter,
      {...letter,lock_type:'timed',content:'not yet'}]};
  }}));
  return {...f,calls};
}

test('The initial private request gets authorized local letters and optional precise recall, with original text and a live reference',async t=>{
  const f=setup(t);
  const item=f.remember('Cedar field — 右边那条路。');
  f.remember('Cedar hidden',{hidden:true});
  f.remember('Cedar other character',{role:'B'});
  const original='还记得“Cedar”吗？也读一下最近的信。';
  const {tool,context,attempt,message}=await f.recall(original,{tools:true});
  const before=context.tokens.memory;
  const index=context.messages.length-1;
  let checks=0;
  const names=await tool.preload(context,signal,()=>{checks++});
  assert.ok(checks>0);
  assert.deepEqual(names,['read_character_letters',...(before?[]:['recall_character_memory'])]);
  assert.deepEqual(f.calls,[['A',{action:'roleLetters',query:''}]]);
  const data=context.messages.slice(0,-1).map(m=>JSON.parse(m.content.split('\n').at(-1)));
  const match=data.flatMap(d=>d.items??[d]).filter(row=>(row.content??row.memory)===item.content);
  assert.equal(match.length,1);
  assert.ok(match[0].ref);
  const {title,content,author,date}=letter;
  assert.deepEqual(data.find(d=>d.tool==='read_character_letters').items,[{title,content,author,date}]);
  assert.equal(context.messages.at(-1).content,original);
  assert.doesNotMatch(JSON.stringify(context.messages),/hidden|other character|sealed|not yet/);
  assert.equal(context.tokens.memory-before,context.messages.slice(index,-1).reduce((sum,m)=>sum+estimateText(m.content),0));
  assert.equal(context.selection.memory,'included');
  const log=f.db.prepare('SELECT injected FROM memory_recall_logs WHERE attempt=?').get(attempt);
  assert.ok(JSON.parse(log.injected).some(row=>row.id===item.id));
  assert.deepEqual(await tool.use({name:'anchor_character_memory',arguments:{ref:match[0].ref,anchored:false},callId:'edit'},signal),{status:'unchanged'});
  f.db.prepare('UPDATE messages SET revision=2 WHERE id=?').run(message);
  assert.throws(tool.verify);
});
test('An explicit document paragraph stays read-only and does not pull in neighboring pages',async t=>{
  for(const text of ['读一下记忆文档《Field Guide》第2段。','Read paragraph 2 of “Field Guide”.']){
    const f=setup(t);
    f.configure({advancedQueries:true});
    await f.action({action:'attachDocument',request:randomUUID(),authorized:true,title:'Field Guide',
      content:'Wrong section\nThe blue orchid grows here.\nOther chapter',tags:[],folder:''});
    const {tool,context}=await f.recall(text,{tools:true});
    await tool.preload(context,signal);
    const data=context.messages.slice(0,-1).map(m=>JSON.parse(m.content.split('\n').at(-1)));
    assert.deepEqual(data.map(d=>d.memory),['The blue orchid grows here.']);
    assert.equal(data[0].source.paragraph,2);
    assert.equal(data[0].source.origin,'document');
    assert.equal(data[0].ref,undefined);
    assert.equal(tool.canCorrect(),false);
  }
});
test('Private letter lookups skip refusals, unrelated chat, write-only requests and disabled retrieval',async t=>{
  const f=setup(t);
  for(const text of ['不要读我的信','别查我的信件','Do not read my letters','写一封信','I trust this information.','我相信你','看看我的信息']){
    const {tool,context}=await f.recall(text,{tools:true});
    assert.deepEqual(await tool.preload(context,signal),[]);
  }
  f.configure({retrieve:false});
  const {tool,context}=await f.recall('Read my letters',{tools:true});
  assert.deepEqual(await tool.preload(context,signal),[]);
  assert.deepEqual(f.calls,[]);
});
test('Preloads enforce the remaining context and revalidate after a local read',async t=>{
  const f=setup(t);
  const text='Read my letters';
  const {tool,context}=await f.recall(text,{tools:true});
  context.inputLimit=context.tokens.memory+30;
  const original=structuredClone(context);
  assert.deepEqual(await tool.preload(context,signal),[]);
  assert.deepEqual(context,original);
  const next=await f.recall(text,{tools:true});
  const initial=f.calls.length;
  await assert.rejects(next.tool.preload(next.context,signal,()=>{
    if(f.calls.length>initial)f.configure({retrieve:false});
  }),{code:'memory_stale'});
  assert.doesNotMatch(JSON.stringify(next.context),/Bring the umbrella/);
});

for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
  test(protocol+' uses one private request for letters, recall and a verified memory write',async t=>{
    const f=setup(t);
    const prior=f.remember('Cedar meeting on Tuesday');
    const question='还记得“Cedar”吗？读一下最近的信。我喜欢带格子的雨伞。';
    const message=f.add(question,{hours:0});
    const candidate={title:'Umbrella',content:'我喜欢带格子的雨伞。',domain:'preference'};
    const reply='Checkered umbrellas, got it.';
    const packets=[];
    const transport=async(_url,input)=>{
      packets.push(input.body.toString());
      const body=mock(protocol,false,true,false,{name:'remember_character_memory',id:'save',
        args:{...candidate,replyAfterSuccess:reply}});
      return new Response(body,{headers:{'content-type':'application/json'}});
    };
    const repository=new ConfigRepository(':memory:');
    const base='https://provider.example/v1/',port=8765,bootstrap=randomUUID();
    repository.approve(base,0);
    const id=repository.save({base,key:'fixture-key',label:'Synthetic',model:'test',protocol,parameters:{}},1);
    repository.activate(id,2);
    const app=createB2({port,bootstrap,repository,transport,core:{register(host,access,headers){
      f.service.register(host,access);
      registerPrivateChat(host,access,repository,transport,headers,undefined,undefined,f.service);
    }}});
    t.after(()=>app.close());
    const host='127.0.0.1:'+port,origin='http://'+host;
    const open=await app.inject({method:'POST',url:'/api/v1/b2/session',headers:{host,origin,authorization:'Bearer '+bootstrap}});
    assert.equal(open.statusCode,200,open.body);
    const headers={host,origin,cookie:open.headers['set-cookie'].split(';')[0],'x-snow-csrf':open.json().csrf};
    const bound=await app.inject({method:'POST',url:'/api/v1/business/memory/bind',headers,payload:{role:'A',channel:randomUUID(),order:1}});
    assert.equal(bound.statusCode,200,bound.body);
    const chat=turn=>app.inject({method:'POST',url:'/api/v1/b2/private-chat',headers,payload:{
      turnId:turn,attemptId:randomUUID(),stream:false,memory:{...bound.json(),message:turn},context:{history:1},
      input:{current:{id:turn,text:question},history:[]}
    }});
    const result=await chat(message);
    assert.equal(packets.length,1);
    assert.equal(result.statusCode,200,result.body);
    assert.equal(result.json().calls,1);
    assert.ok(result.json().snapshotReads.includes('read_character_letters'));
    assert.doesNotMatch(result.body,/Cedar|Bring the umbrella/);
    assert.equal(packets[0].split(prior.content).length-1,1);
    assert.ok(packets[0].includes('Bring the umbrella.'));
    assert.doesNotMatch(packets[0],/sealed|not yet/);
    assert.deepEqual(result.json().reply.bubbles,[reply]);
    assert.equal(f.records.A.filter(row=>row.content===candidate.content).length,1);
    assert.equal(f.records.B.length,0);
    f.writer.rememberFromChat=async()=>({status:'unavailable'});
    const failed=await chat(f.add(question,{hours:0}));
    assert.equal(packets.length,2);
    assert.equal(failed.statusCode,200,failed.body);
    assert.equal(failed.json().calls,1);
    assert.ok(failed.json().reply.bubbles.length);
    assert.ok(!failed.body.includes(reply));
    assert.equal(f.records.A.filter(row=>row.content===candidate.content).length,1);
  });
}
