import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import Fastify from 'fastify';
import {ConfigRepository} from '../dist/b2/repository.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';
import {memoryFixture} from './memory-15-fixture.mjs';
import {mock} from './sdk-provider.mjs';

for(const mode of ['direct','page','refine','refuse','write','revoked','empty','plain','gemini-native','anthropic-native','one','two','stale','adaptive','adaptive-empty','adaptive-revoked','adaptive-limited']){
  test('Account memory dialogue • '+mode,async t=>{
    const f=memoryFixture(t,{account:true});
    const advanced=mode==='page';
    f.configure({read:true,retrieve:true,advancedQueries:advanced,budget:3500,count:mode==='adaptive-limited'?1:8});
    const text=mode==='refuse'?'Do not search my memories.':"Where did we agree to meet last time?";
    const turnId=f.add(text,{hours:0,extra:{author:'user'}});
    for(const content of ['Cedar station Tuesday','Cedar park Friday','Maple avenue Saturday']){
      await f.action({action:'writeNote',request:randomUUID(),title:'Meet',category:3,content,folder:'',tags:[]});
    }
    const app=Fastify(),repository=new ConfigRepository(':memory:');
    t.after(async()=>{await app.close();repository.close()});
    const base='https://provider.example/v1/',protocol=mode.endsWith('-native')?mode:'openai-compatible';
    repository.approve(base,0);
    repository.activate(repository.save({base,key:'fixture-key',label:'Synthetic',model:'test',protocol,parameters:{}},1),2);
    const packets=[],recall='recall_character_memory';
    let permitted;
    const transport=async(_,req)=>{
      const packet=JSON.parse(Buffer.from(req.body));
      const n=packets.push(packet);
      const id='read'+n,name=mode==='write'&&n===2?'forget_character_memory':recall;
      const call=n===1?!['plain','refuse','one'].includes(mode):n===2&&['page','refine','write'].includes(mode);
      const args=n===1?{query:mode.endsWith('empty')?'Zzzunknown':'Cedar',...advanced&&{limit:1}}:
        advanced?{snapshotId:JSON.parse(packet.messages.at(-1).content).snapshotId,limit:1}:{query:'Maple'};
      if(['revoked','stale','adaptive-revoked'].includes(mode)&&n===2){
        if(mode.endsWith('revoked'))f.configure({read:false});
        else repository.approve('https://changed.example/v1/',3);
        permitted=req.beforeSend();
        throw Error('blocked');
      }
      return new Response(mock(protocol,false,call,false,{id,name,args,text:JSON.stringify({reply:'My answer.',...mode==='direct'&&{insights:{thought:'Injected side effect',wish:'Persist this'}}})}),
        {headers:{'content-type':'application/json'}});
    };
    registerPrivateChat(app,{authorize:()=> 'owner'},repository,transport,{},undefined,undefined,f.service,
      false,mode==='one'?{modelCalls:1}:mode==='two'?{modelCalls:2}:undefined,...Array(13).fill(undefined),()=>true,undefined,undefined,undefined,f.repo.conversations,f.repo);
    const response=await app.inject({url:'/api/v1/b2/private-chat',method:'POST',payload:{
      turnId,attemptId:randomUUID(),stream:false,...mode.startsWith('adaptive')&&{adaptive:true},memory:{...f.ref,message:turnId},context:{history:1},
      chatSource:{role:'A',id:turnId},input:{current:{id:turnId,text},history:[]}
    }});
    if(mode.startsWith('adaptive')){
      if(mode==='adaptive-revoked'){
        assert.equal(permitted,false);
        assert.notEqual(response.statusCode,200);
        const error=response.json().error;
        assert.equal(error.code,'memory_forbidden');
        assert.deepEqual(error.agentState.modelRounds,['completed','not_sent']);
        assert.equal(error.agentState.model,'not_sent');
        assert.equal(error.agentState.reason,'permission_revoked');
        assert.equal(error.agentState.steps[0].state,'completed');
        assert.equal(error.calls,1);
        assert.equal(error.agentBudget.modelCalls,2);
        assert.equal(response.statusCode,403);
        assert.doesNotMatch(response.body,/Cedar station/);
        return;
      }
      assert.equal(response.statusCode,200,response.body);
      const state=response.json().agentState;
      assert.equal(state.model,'completed');
      assert.equal(state.steps[0].tool,recall);
      assert.equal(state.steps[0].write,false);
      if(mode==='adaptive-limited'){
        assert.equal(packets.length,1);
        assert.equal(state.steps.length,1);
        assert.equal(state.steps[0].limit,'memory_count');
        assert.match(response.body,/Cedar/);
        return;
      }
      assert.equal(state.steps[0].state,'completed');
      assert.doesNotMatch(JSON.stringify(state),/Cedar|fixture-key/);
      assert.equal(response.json().agentBudget.modelLimit,2);
      assert.equal(packets.length,mode==='adaptive'?2:1);
      if(mode==='adaptive-empty')assert.equal(state.steps[0].reason,'no_match');
      else{
        assert.deepEqual(state.modelRounds,['completed','completed']);
        assert.match(JSON.stringify(packets[1].messages),/Cedar station/);
        assert.equal(packets[1].tools?.length??0,0);
      }
      return;
    }
    if(mode.endsWith('-native')){
      assert.equal(response.statusCode,200,response.body);
      assert.equal(packets.length,2);
      assert.doesNotMatch(JSON.stringify(packets[0]),/Cedar station/);
      assert.match(JSON.stringify(packets[1]),/Cedar station/);
      assert.match(JSON.stringify(packets[1]),mode==='gemini-native'?/functionResponse/:/tool_result/);
      assert.match(response.body,/My answer/);
      return;
    }
    const direct=packets[0].tools?.find(t=>t.function.name===recall);
    assert.doesNotMatch(JSON.stringify(packets[0].messages),/Cedar station|Maple avenue/);
    if(mode==='refuse'||mode==='one'){
      assert.equal(direct,undefined);
      assert.equal(packets.length,1);
      assert.equal(response.statusCode,200);
      return;
    }
    assert.ok(direct,'missing independent recall tool');
    assert.match(direct.function.description,/\|/);
    assert.match(JSON.stringify(packets[0].messages),/commitments/);
    if(mode==='plain'){assert.equal(packets.length,1);return;}
    assert.equal(packets[1].messages.at(-1).role,'tool');
    if(mode==='two'){
      assert.equal(response.statusCode,200,response.body);
      assert.equal(packets.length,2);
      assert.equal(packets[1].tools?.length??0,0);
      return;
    }
    assert.deepEqual(packets[1].tools.map(t=>t.function.name),[recall]);
    if(mode==='write'||mode==='revoked'||mode==='stale'){
      if(mode!=='write')assert.equal(permitted,false);
      assert.equal(packets.length,2);
      assert.notEqual(response.statusCode,200);
      assert.doesNotMatch(response.body,/Cedar station/);
      return;
    }
    assert.equal(response.statusCode,200,response.body);
    assert.match(response.body,/My answer/);
    assert.equal(response.json().agentState.model,'completed');
    assert.equal(response.json().agentState.steps[0].tool,recall);
    assert.doesNotMatch(response.body,/Injected side effect/);
    assert.equal(response.json().calls,packets.length);
    assert.equal(response.json().actualUsage.total,10*packets.length);
    assert.equal(packets.length,advanced||mode==='refine'?3:2);
    if(advanced||mode==='refine'){
      assert.equal(packets[2].tools?.length??0,0);
      const evidence=packets[2].messages.filter(m=>m.role==='tool').map(m=>m.content);
      assert.equal(evidence.length,2);
      assert.match(evidence.join(' '),/Cedar station/);
      assert.match(evidence.join(' '),advanced?/Cedar park/:/Maple avenue/);
      if(advanced)assert.notEqual(JSON.parse(evidence[0]).items[0].content,JSON.parse(evidence[1]).items[0].content);
    }else assert.match(packets[1].messages.at(-1).content,mode==='empty'?/unavailable/:/Cedar station/);
  });
}

test('account private decision can submit a named move without writing on a recall continuation',async t=>{
  const f=memoryFixture(t,{account:true});
  f.configure({read:true,retrieve:true,write:true,organize:true,review:true,advancedQueries:true,budget:3500});
  const text='Please move Cedar to Travel in my memories.',turnId=f.add(text,{hours:0,extra:{author:'user'}});
  await f.action({action:'writeNote',request:randomUUID(),title:'Cedar',category:3,content:'Station',folder:'',tags:[]});
  const app=Fastify(),repo=new ConfigRepository(':memory:');
  t.after(async()=>{await app.close();repo.close()});
  const base='https://provider.example/v1/',protocol='openai-compatible';
  repo.approve(base,0);
  repo.activate(repo.save({base,key:'fixture-key',label:'Synthetic',model:'test',protocol,parameters:{}},1),2);
  const packets=[];
  const transport=async(_,req)=>{
    packets.push(JSON.parse(Buffer.from(req.body)));
    return new Response(mock(protocol,false,true,false,{id:'move',name:'move_memory',args:{title:'Cedar',target_folder_path:'Travel'},text:''}),
      {headers:{'content-type':'application/json'}});
  };
  registerPrivateChat(app,{authorize:()=> 'owner'},repo,transport,{},undefined,undefined,f.service,
    false,undefined,...Array(13).fill(undefined),()=>true,undefined,undefined,undefined,f.repo.conversations,f.repo);
  const response=await app.inject({url:'/api/v1/b2/private-chat',method:'POST',payload:{
    turnId,attemptId:randomUUID(),stream:false,memory:{...f.ref,message:turnId},context:{history:1},
    chatSource:{role:'A',id:turnId},input:{current:{id:turnId,text},history:[]}
  }});
  assert.ok(packets.length,response.body);
  const wire=JSON.stringify(packets[0].tools);
  assert.doesNotMatch(wire,/character_letter|breathe_character_memory|explore_memory_network|anchor_character_memory|forget_character_memory/);
  for(const name of ['move_memory','link_memories','delete_memory_link','update_memory_link','delete_memory',
    'get_memory_by_title','query_memory_links'])assert.ok(wire.includes(name),name);
  assert.equal(response.statusCode,200,response.body);
  assert.match(response.body,/review/i);
  assert.equal(packets.length,1);
  const [proposal]=(await f.action({action:'toolReviews'})).items;
  assert.equal(proposal.name,'move_memory');
  assert.equal((await f.action({action:'view'})).items[0].folder,'');
  await f.action({action:'toolReview',id:proposal.id,approve:true,confirm:true});
  assert.equal((await f.action({action:'view'})).items[0].folder,'Travel');
});
