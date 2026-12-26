import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import Fastify from 'fastify';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';

function fixture(t,readOnly=false){
  const directory=mkdtempSync(join(tmpdir(),'role-effects-'));
  const models=new ConfigRepository(':memory:'),base='https://model.example/v1/';
  models.approve(base,0);
  models.activate(models.save({base,key:'fixture',model:'mock',label:'mock',protocol:'openai-compatible',parameters:{}},1),2);
  const state={calls:0,live:true,valid:true,receipts:[]};
  const turnId=randomUUID(),text='合成测试';
  const hosts=new Set();
  t.after(async()=>{
    for(const close of hosts)await close();
    models.close();
    rmSync(directory,{recursive:true,force:true});
  });
  state.open=(account='a')=>{
    const repo=new ProfileRepository(join(directory,account+'.sqlite')),app=Fastify();
    if(!repo.get('char','role')){
      repo.db.exec("INSERT INTO imports(digest,summary,conversation_summary) VALUES('mock','{}','{}')");
      repo.save('char','role',0,{name:'Mock'},randomUUID(),randomUUID());
      repo.conversations.saveMessages('role',randomUUID(),{action:'append',messages:[
        {id:'message',profile:{role:'role',author:'user',text,turnId,createdAt:Date.now()}}]});
    }
    const source={matches:(role,turn,value)=>repo.conversations.chatSourceCurrent({role,id:'message'},turn,value),
      tools:()=>[{name:'action',description:'Synthetic operation.',readOnly,
        inputSchema:{type:'object',properties:{},additionalProperties:false},validateArguments:()=>true,
        current:()=>state.valid,async invoke(){
          state.calls++;
          if(!readOnly)throw Error('unknown external outcome');
          return 'ok';
        }}]};
    const transport=async(_,req)=>{
      if(req.beforeSend?.()===false)throw Error('cancelled');
      const body=JSON.parse(req.body),tools=body.tools?.map(t=>t.function.name)??[];
      const name=tools.includes('sp_ext_action')?'sp_ext_action':tools.includes('use_package')?'use_package':undefined;
      if(name){
        const args=name==='use_package'?{packages:['plugins']}:{};
        return Response.json({choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:null,
          tool_calls:[{id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]}}]});
      }
      state.receipts.push(body.messages.at(-1).content);
      return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:'{"reply":"已收到"}'}}]});
    };
    registerPrivateChat(app,{authorize:()=>account},models,transport,{},undefined,{privateOwner:true},
      ...Array(18).fill(undefined),()=>state.live,source,repo.conversations,repo);
    const post=()=>app.inject({url:'/api/v1/b2/private-chat',method:'POST',headers:{'x-sp-bill-role':'role'},
      payload:{turnId,attemptId:randomUUID(),stream:false,context:{},personal:{mcp:true},input:{history:[],current:{id:turnId,text}}}});
    const close=async()=>{await app.close();repo.close();hosts.delete(close);};
    hosts.add(close);
    return {post,close};
  };
  return state;
}

test('a private turn cannot repeat an unknown plugin action on another page or after restart',async t=>{
  const state=fixture(t),first=state.open(),second=state.open();
  for(const page of [first,second]){
    const result=await page.post();
    assert.equal(result.statusCode,200,result.body);
  }
  await first.close();
  await second.close();
  const retry=await state.open().post();
  assert.equal(retry.statusCode,200,retry.body);
  assert.equal(state.calls,1);
  assert.ok(state.receipts.every(value=>JSON.parse(value).status==='unavailable'));
  await state.open('other').post();
  assert.equal(state.calls,2);
});
test('local read-only plugins stay available after restart',async t=>{
  const state=fixture(t,true);
  const first=state.open();
  await first.post();
  await first.close();
  await state.open().post();
  assert.equal(state.calls,2);
});
