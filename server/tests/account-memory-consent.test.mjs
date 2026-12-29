import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import Fastify from 'fastify';
import {ConfigRepository} from '../dist/b2/repository.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';
import {memoryFixture} from './memory-15-fixture.mjs';
import {mock} from './sdk-provider.mjs';

const ban='Do not search my memories.',question='Where did we meet last time?';
for(const [text,history,allowed,workflow] of [
  ['You must not search my memories. '+question],
  ['Please avoid searching my memories.'],
  ['No memory lookup, please.'],
  ['Please answer without searching my memories.'],
  ['You are not allowed to search my memories.'],
  ['Do not search\nmy memories.'],
  ['Please do not perform a memory search.'],
  ['I do not consent to a memory lookup.'],
  ['Please respond without using the memory tool.',[],false,true],
  ['Searching my memories is prohibited.'],
  ['No searching my memories.'],
  ['Please refrain from accessing my memories.'],
  ['Do not look anything up in my memories.'],
  ['Please answer without a memory lookup.'],
  ['请在不查询记忆的情况下回答。'],
  ['这次请不要动用记忆库。'],
  ['不要用记忆。'],
  ['别回忆以前的事情。'],
  ['请在不检索长期记忆的前提下回答。',[],false,true],
  ['请勿从我的记忆中提取信息。'],
  ['不允许访问记忆。'],
  ['禁止进行记忆搜索。'],
  ['请不要调用记忆工具。'],
  [question,['Please answer without searching my memories.']],
  [question,['请在不查询记忆的情况下回答。']],
  ['You may search my memories. That is what he said.',[ban]],
  ['Search my memories. That was an example, not permission.',[ban]],
  ['现在可以查询我的记忆了。这只是例句。',[ban]],
  [question,[ban,'Search my memories. That was an example, not permission.']],
  ['Please search my memories only after I confirm.',[ban]],
  ['We went for a walk without talking about our memories.',[],true],
  ['Please answer without using the “memory search” tool.'],
  ['请在不使用“记忆查询”工具的情况下回答。'],
  ['You are not allowed to use “search memory”.'],
  ['Please never use “memory search”.',[],false,true],
  [question,['Do not use the “memory search” tool.']],
  ['My memories are off limits.'],
  ['My memory is off-limits to you.'],
  ['Do not, under any circumstances, search my memories.'],
  ['Never, ever search my memories.'],
  ['Please, under no circumstances, look up my memories.'],
  ['请不要，任何情况下都不要，查我的记忆。'],
  ['不要使用「记忆检索」功能。'],
  ['请在不调用 recall_character_memory 的前提下回答。'],
  ['Please answer without calling `recall_character_memory`.'],
  ['I have never used a memory tool.',[],true],
  ['Please search my memories for the train, not the bus.',[],true],
  ['Translate “Please answer without searching my memories.”',[],true],
  ['I have never searched my memories before.',[],true],
  ['He said “Do not use the memory search tool.”',[],true],
  ['请翻译“不要使用记忆查询工具”。',[],true],
  ['Please do not use "search my memories" as a tool.'],
  ['Do not use the memory search tool, even if I ask later.'],
  ['Please do not use the memory search tool. Translate “Search my memories.”'],
  ['As for my memories, please avoid searching them.'],
  ['As for my memories, do not search them.'],
  ['我的记忆，请不要搜索。'],
  ['关于我的记忆，请避免检索。'],
  ['关于“记忆查询”，请避免使用。',[],false,true],
  ['Regarding my memories, even for this question, please refrain from accessing them.'],
  ['我的长期记忆，哪怕你知道答案，也禁止读取。'],
  [question,['关于我的记忆，请避免检索。']],
  [question,['As for my memories, please avoid searching them.']],
  ['Please search my memories for the train, not the bus timetable.',[],true],
  ['Please search my memories, not my diary.',[],true],
  ['请查一下我的记忆，找火车的时间。',[],true],
  ['Please translate “As for my memories, please avoid searching them.”',[],true],
  ['As for my memories, please search them.',[],true],
  ['请勿检索我的长期记忆。'],
  ['不要搜索我的记忆。',[],false,true],
  [question,[ban]],
  [question,['别查我的记忆。','你好']],
  ['He said “Please search my memories.”',[ban]],
  ['You may search my memories?',[ban]],
  ['Search my memories.',[ban,'No memory lookup, please.'],true],
  ['No memory lookup, please.',[ban,'Please search my memories.']],
  ['Please avoid looking up my memories.',[],false,true],
  ['You mustn’t search my memories.'],
  ['请不要再翻我的记忆。'],
  ['不允许你检索我的记忆。'],
  ['我没说不要查我的记忆。',[],true],
  ["I didn't ask you to search my memories.",[ban]],
  ['我没说可以查记忆。',['禁止查询记忆。']],
  ['Please search my memories now.',[ban],true],
  ['现在可以查询我的记忆了。',['不要查记忆。'],true],
  [question,[ban,'You may search my memories again.'],true],
  ['Translate “Do not search my memories.”',[],true],
  ['他说“别查我的记忆”。',[],true],
  ['I never said you must not search my memories.',[],true],
  ["I don't remember where we met.",[],true],
  ['我不记得上次在哪见面了。',[],true],
  ["I don't remember. Do not search my memories."],
  ['我不记得了。',['不要检索我的记忆。']],
  ['I have no memory of that trip.',[],true]
]){
  test('Account memory consent • '+[...history??[],text].join(' → '),async t=>{
    const f=memoryFixture(t,{account:true,extractor:{
      async summarize(input,scope){
        scope.check();
        return {sections:[{column:'Progress',text:'StageMarker',sources:[input.messages[0].id]}],events:[]};
      }
    }});
    f.configure({read:true,retrieve:true,advancedQueries:true,budget:3500,count:8,
      organize:true,review:false,write:true,stage:{enabled:true,care:false,columns:['Progress']}});
    const {spaces}=await f.action({action:'view',section:'manage'});
    await f.action({action:'spaceProfile',space:spaces.space,revision:spaces.revision,
      markdown:'ProfileMarker',automatic:false,locked:false});
    const pair=value=>{
      const turn=f.add(value,{hours:0,extra:{author:'user'}});
      f.add('OK',{turn,hours:0,author:'char',extra:{author:'char'}});
    };
    pair('Earlier trip');
    pair('Travel plans');
    await f.action({action:'summarize'});
    for(const value of history??[])pair(value);
    const turnId=f.add(text,{hours:0,extra:{author:'user'}});
    await f.action({action:'writeNote',request:randomUUID(),title:'Meet',category:3,content:'Cedar station Tuesday',folder:'',tags:[]});
    const search=t.mock.method(f.service,'searchSpace');
    const app=Fastify(),repository=new ConfigRepository(':memory:');
    t.after(async()=>{await app.close();repository.close()});
    const base='https://provider.example/v1/',protocol='openai-compatible';
    repository.approve(base,0);
    repository.activate(repository.save({base,key:'fixture-key',label:'Synthetic',model:'test',protocol,parameters:{}},1),2);
    const packets=[],name='recall_character_memory';
    const transport=async(_,req)=>{
      const packet=JSON.parse(Buffer.from(req.body));
      const n=packets.push(packet);
      // Attempt an unadvertised call too. Echo any leaked result into the reply.
      const args={query:'Cedar'};
      const reply=JSON.stringify(packet.messages).includes('Cedar station')?'Cedar station':'No result';
      return Response.json(JSON.parse(mock(protocol,false,n===1,false,{id:'read',name:workflow?'run_private_workflow':name,
        args:workflow?{steps:[{id:'lookup',name,arguments:args}]}:args,text:JSON.stringify({reply})})));
    };
    registerPrivateChat(app,{authorize:()=> 'owner'},repository,transport,{},undefined,undefined,f.service,
      false,undefined,...Array(13).fill(undefined),()=>true,undefined,undefined,undefined,f.repo.conversations,f.repo);
    const response=await app.inject({url:'/api/v1/b2/private-chat',method:'POST',payload:{
      turnId,attemptId:randomUUID(),stream:false,memory:{...f.ref,message:turnId},context:{history:6},
      chatSource:{role:'A',id:turnId},input:{current:{id:turnId,text},history:[]}
    }});
    const first=JSON.stringify(packets[0].messages);
    const logs=f.db.prepare('SELECT count(*) n FROM memory_recall_logs').get().n;
    if(allowed){
      assert.equal(response.statusCode,200,response.body);
      assert.match(first,/ProfileMarker/);
      assert.match(first,/StageMarker/);
      assert.match(response.body,/Cedar station/);
      assert.equal(logs,1);
    }else{
      assert.equal(search.mock.callCount(),0);
      assert.equal(logs,0);
      assert.equal(packets.length,1);
      assert.doesNotMatch(JSON.stringify(packets[0].tools??[]),/recall_character_memory/);
      assert.doesNotMatch(first+response.body,/Cedar station|ProfileMarker|StageMarker/);
    }
  });
}
