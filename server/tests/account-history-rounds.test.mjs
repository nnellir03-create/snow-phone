import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {request} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {createCore} from '../dist/core/app.js';
import {ContextBuilder,LanguageScenes} from '../dist/context.js';

async function fixture(t,contextWindow,agentLimits,truncated=false,rows,tokens=1024){
  const repo=new ProfileRepository(':memory:'),repository=new ConfigRepository(':memory:');
  const base='https://provider.example/v1/',generation=randomUUID(),bootstrap=randomUUID();
  repository.approve(base,0);
  repository.activate(repository.save({base,key:'mock-only',label:'Synthetic',model:'fixture',
    protocol:'openai-compatible',parameters:{contextWindow,tokens}},1),2);
  repo.db.exec("INSERT INTO imports(digest,summary,conversation_summary,apps_summary) VALUES('fixture','{}','{}','{}')");
  repo.save('char','role',0,{name:'Synthetic'},randomUUID(),randomUUID());
  const turnId=randomUUID(),text='Now',history=[];
  const insert=repo.db.prepare("INSERT INTO messages(role_id,id,ordinal,author,revision,turn_id,payload) VALUES('role',?,?,?,1,?,?)");
  function save(id,author,text,turn){
    const ordinal=history.length;
    insert.run(id,ordinal,author,turn,JSON.stringify({id,role:'role',author,text,turnId:turn,createdAt:ordinal+1}));
    if(id!=='now')history.push(text);
  }
  for(let i=0;i<(rows?.length??53);i++){
    const turn=randomUUID();
    const [question,answer]=rows?.[i]??['Q'+i,'A'+i+'雪'.repeat(340)];
    save('q'+i,'user',question,turn);
    if(answer)save('a'+i,'char',answer,turn);
  }
  save('now','user',text,turnId);
  const packets=[];
  const transport=async(_,input)=>{
    assert.equal(input.beforeSend(),true);
    packets.push(JSON.parse(input.body));
    if(truncated)return Response.json({choices:[{finish_reason:'length',message:{role:'assistant',content:typeof truncated==='string'?truncated:'{"reply":'}}],
      usage:{prompt_tokens:18000,completion_tokens:1024,total_tokens:19024}});
    return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:'{"reply":"OK"}'}}]});
  };
  const origin='https://phone.example',host='phone.example';
  const socketPath=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(tmpdir(),randomUUID()+'.sock');
  const app=createCore({port:8765,bootstrap,repository,agentLimits,authority:{repo,guard(){},generation},
    accountId:randomUUID(),accountActive:()=>true,accountClaim:()=>true,chat:{transport,approveAddress:async()=>{}},
    proxy:{origin,path:socketPath,isHealth:()=>false,accept:req=>req.headers.host===host}});
  t.after(()=>app.close());
  await app.listen({path:socketPath});
  const headers={origin,host,'content-type':'application/json','x-snow-phone-generation':generation,'x-sp-bill-role':'role'};
  async function post(path,payload,status,extra={}){
    const res=await new Promise((resolve,reject)=>{
      const req=request({method:'POST',socketPath,path,headers:{...headers,...extra},agent:false},resolve);
      req.on('error',reject);
      req.end(JSON.stringify(payload));
    });
    let body='';
    for await(const chunk of res.setEncoding('utf8'))body+=chunk;
    assert.equal(res.statusCode,status,body);
    return {data:JSON.parse(body),cookie:res.headers['set-cookie']?.[0].split(';')[0]};
  }
  const login=await post('/api/v1/b2/session',{},200,{authorization:'Bearer '+bootstrap});
  Object.assign(headers,{cookie:login.cookie,'x-snow-csrf':login.data.csrf});
  const bound=await post('/api/v1/business/memory/bind',{role:'role',channel:randomUUID(),order:1},200);
  const send=async(count,status,prior)=>(await post('/api/v1/b2/private-chat',{
    turnId,attemptId:randomUUID(),stream:false,memory:{...bound.data,message:'now'},chatSource:{role:'role',id:'now'},personal:{mcp:true},
    context:{history:count},input:{history:prior,current:{id:turnId,text}}
  },status)).data;
  const denied=await send(1,403,[{role:'user',text:'unverified'}]);
  assert.equal(denied.error,'memory_history_mismatch');
  assert.equal(packets.length,0);
  const chat=(count,status=200)=>send(count,status,[]);
  return {chat,packets,history};
}

test('private history follows turns beyond 8000 tokens, including with a retired window',async t=>{
  const rows=Array.from({length:53},(_,i)=>['Q'+i+' '+'雪'.repeat(300)]);
  for(const contextWindow of [undefined,null,4096]){
    const {chat,packets}=await fixture(t,contextWindow,undefined,false,rows);
    const result=await chat(52);
    const [sent]=packets;
    assert.equal(result.selection.includedTurns,52);
    assert.equal(result.selection.historyReason,'turn_limit');
    assert.ok(result.estimatedInput.history>24000);
    assert.deepEqual(sent.messages.filter(m=>m.content.startsWith('Q')).map(m=>m.content),rows.slice(1).flat());
    assert.equal(sent.max_tokens,1024);
    assert.equal(sent.contextWindow,undefined);
    assert.equal(result.selection.inputBudgetTokens,null);
    assert.equal(result.selection.inputBudgetBytes,null);
  }
});

test('private chat ignores retired windows, preserves output settings and still supports bounded assembly',async t=>{
  const rows=Array.from({length:50},(_,i)=>['Q'+i,'A'+i+'x'.repeat(650)]);
  const history=rows.flatMap(([q,a])=>[{role:'user',text:q},{role:'assistant',text:a}]);
  for(const [contextWindow,tokens,limit] of [[20000,2000,54000],[6000,2000,12000],[null,2000,24000]]){
    const {chat,packets}=await fixture(t,contextWindow,undefined,false,rows,tokens);
    const result=await chat(50);
    const [sent]=packets;
    const n=sent.messages.filter(m=>m.role==='assistant').length;
    assert.equal(n,50);
    const bounded=new ContextBuilder().build('private-chat',new LanguageScenes().get('private-chat','text'),
      {current:{text:'Next'},history},{input:limit,settings:{history:50}});
    const kept=bounded.messages.filter(m=>m.role==='assistant').length;
    assert.equal(kept===50,contextWindow===20000);
    assert.ok(kept>0);
    assert.equal(bounded.selection.includedTurns,kept);
    assert.equal(bounded.selection.historyReason,kept===50?'none':'budget');
    assert.ok(Object.values(bounded.tokens).reduce((a,b)=>a+b,4)<=limit);
    assert.ok(n>0);
    assert.equal(result.selection.requestedTurns,50);
    assert.equal(result.selection.includedTurns,n);
    assert.equal(result.selection.historyReason,n===50?'none':'budget');
    assert.equal(result.selection.inputBudgetBytes,null);
    assert.ok(result.estimatedInput.history>32500);
    assert.equal(sent.max_tokens,tokens);
    assert.equal(sent.contextWindow,undefined);
  }
});

for(const window of [null,4096])test('account private chat selects saved rounds with model window '+window,async t=>{
  const {chat,packets,history}=await fixture(t,window);
  const {selection,estimatedInput,agentBudget}=await chat(52);
  assert.equal(packets.length,1);
  assert.equal(selection.requestedTurns,52);
  assert.equal(selection.includedTurns,52);
  assert.equal(selection.historyReason,'turn_limit');
  assert.equal(selection.inputBudgetBytes,null);
  assert.equal(selection.inputBudgetTokens,null);
  assert.equal(selection.contextWindow,null);
  assert.equal(selection.outputReserveTokens,1024);
  assert.equal(selection.outputLimitSource,'configured');
  assert.ok(estimatedInput.history>52000);
  assert.equal(packets[0].max_tokens,1024);
  assert.equal(agentBudget.modelCalls,1);
  assert.equal(agentBudget.modelLimit,1);
  assert.equal(agentBudget.toolCalls,0);
  const sent=packets[0].messages.map(m=>m.content);
  assert.deepEqual(sent.filter(s=>/^[QA]\d/.test(s)),history.slice(2));
  assert.ok(!sent.includes('unverified'));
});

test('a complete non-streaming text reply at the limit survives without a second request',async t=>{
  const {chat,packets}=await fixture(t,null,undefined,'{"reply":"Hello."}');
  const result=await chat(52);
  assert.equal(result.outputLimit.completeText,true);
  assert.deepEqual(result.reply.bubbles,['Hello.']);
  assert.equal(result.actualUsage.output,1024);
  assert.equal(result.agentBudget.modelLimit,1);
  assert.equal(result.agentBudget.toolCalls,0);
  assert.equal(packets.length,1);
});

test('an incomplete non-streaming reply reports usage and never retries or executes tools',async t=>{
  const {chat,packets}=await fixture(t,null,undefined,true);
  const {error}=await chat(52,502);
  assert.equal(error.code,'upstream_output_truncated');
  assert.equal(error.actualUsage.output,1024);
  assert.equal(error.selection.outputLimitSource,'configured');
  assert.equal(error.agentBudget.toolCalls,0);
  assert.equal(error.agentBudget.modelCalls,1);
  assert.equal(packets.length,1);
});

test('the account history count still has a hard limit before dispatch',async t=>{
  const {chat,packets}=await fixture(t,null);
  await chat(1001,400);
  assert.equal(packets.length,0);
});

test('complete account history still obeys the agent token ceiling before dispatch',async t=>{
  const {chat,packets}=await fixture(t,null,{tokens:12000});
  const {error}=await chat(52,429);
  assert.equal(error.code,'agent_token_limit');
  assert.equal(error.agentBudget.modelCalls,0);
  assert.equal(packets.length,0);
});
