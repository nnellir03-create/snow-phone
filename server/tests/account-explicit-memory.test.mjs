import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import Fastify from 'fastify';
import {ConfigRepository} from '../dist/b2/repository.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';
import {memoryFixture} from './memory-15-fixture.mjs';
import {mock} from './sdk-provider.mjs';
import {transferRequest} from '../dist/memory/exchange.js';

const lookups={
  recall_character_memory:{title:'Hazel'},
  get_memory_by_title:{title:'Hazel'},
  query_memory_links:{source_title:'Elm'}
};
for(const first of Object.keys(lookups))for(const second of Object.keys(lookups))if(first!==second)
for(const outcome of ['memory_count','already_provided','no_match'])
test('account workflow preserves prior evidence · '+first+' → '+second+' · '+outcome,async t=>{
  const f=memoryFixture(t,{account:true});
  f.configure({read:true,retrieve:true,structure:true,advancedQueries:true,write:true,organize:true,review:false,
    budget:3500,count:outcome==='memory_count'?1:8});
  const now=Date.now();
  const memories=['Elm','Hazel'].map(title=>({title,uuid:randomUUID(),content:title+' leaf',contentType:'text',
    source:'external',credibility:1,importance:0.7,createdAt:now,updatedAt:now,folderPath:null,tagNames:[]}));
  const file={version:'1.0',exportDate:now,memories,links:[{sourceUuid:memories[0].uuid,targetUuid:memories[1].uuid,
    type:'visits',weight:0.6,description:'test'}]};
  const {preview}=await f.action(transferRequest.parse({action:'previewImport',file}));
  const {transfers}=await f.action(transferRequest.parse({action:'importMemories',file,preview,confirm:true}));
  await f.action({action:'reviewTransfer',batch:transfers[0].id,confirm:true});
  const text='Look up my memories about Hazel and Elm.',turnId=f.add(text,{hours:0,extra:{author:'user'}});
  const app=Fastify(),repo=new ConfigRepository(':memory:');
  t.after(async()=>{await app.close();repo.close();});
  const base='https://provider.example/v1/',protocol='openai-compatible';
  repo.approve(base,0);
  repo.activate(repo.save({base,key:'fixture-key',label:'Synthetic',model:'test',protocol,parameters:{}},1),2);
  let calls=0;
  const transport=async()=>{
    calls++;
    const args=outcome==='no_match'?{[Object.keys(lookups[second])[0]]:'Missing'}:lookups[second];
    const steps=[{id:'first',name:first,arguments:lookups[first]},{id:'second',name:second,arguments:args}];
    return new Response(mock(protocol,false,true,false,{id:'lookup',name:'run_private_workflow',
      args:{steps,replyIfFailed:'Wrong failure',replyIfUnavailable:'Wrong fallback'},text:''}),
      {headers:{'content-type':'application/json'}});
  };
  registerPrivateChat(app,{authorize:()=> 'owner'},repo,transport,{},undefined,undefined,f.service,
    false,undefined,...Array(13).fill(undefined),()=>true,undefined,undefined,undefined,f.repo.conversations,f.repo);
  const response=await app.inject({url:'/api/v1/b2/private-chat',method:'POST',payload:{
    turnId,attemptId:randomUUID(),stream:false,memory:{...f.ref,message:turnId},context:{history:1},
    chatSource:{role:'A',id:turnId},input:{current:{id:turnId,text},history:[]}
  }});
  assert.equal(response.statusCode,200,response.body);
  const {reply,agentState}=response.json();
  assert.equal(calls,1);
  assert.equal(agentState.steps[1].limit??agentState.steps[1].reason,outcome);
  assert.equal(JSON.stringify(reply).match(/Hazel leaf/g)?.length,1,JSON.stringify(reply));
  assert.doesNotMatch(JSON.stringify(reply),/Wrong/);
  assert.match(JSON.stringify(reply),outcome==='memory_count'?/count limit/:outcome==='already_provided'?/already provided/:/No matching memories/);
});

for(const mode of ['plain','workflow','continuation','denied','context','dated','ranked','paging','page budget']){
  test('Account chat waits for a model memory query • '+mode,async t=>{
    const f=memoryFixture(t,{account:true,extractor:{
      async summarize(input,scope){
        scope.check();
        return {sections:[{column:'Progress',text:'Earlier journey',sources:[input.messages[0].id]}],events:[]};
      }
    }});
    const limited=mode==='page budget',paging=mode==='paging'||limited;
    const dated=mode==='dated',ranked=mode==='ranked',workflow=mode==='workflow'||dated||ranked||paging;
    f.configure({read:true,retrieve:mode!=='denied',advancedQueries:dated||ranked||paging,budget:3500,count:limited?1:8});
    const pair=text=>{
      const turn=f.add(text,{hours:0,extra:{author:'user'}});
      return f.add('Answer to '+text,{hours:0,author:'char',turn,extra:{author:'char'}});
    };
    let quoted;
    if(mode==='context'){
      f.configure({organize:true,review:false,write:true,stage:{enabled:true,care:false,columns:['Progress']}});
      const {spaces}=await f.action({action:'view',section:'manage'});
      await f.action({action:'spaceProfile',space:spaces.space,revision:spaces.revision,
        markdown:'Mint tea preference',automatic:true,locked:false});
      pair('Superseded raw turn');
      quoted=pair('Quoted original');
      await f.action({action:'summarize'});
      pair('First suffix');
      pair('Second suffix');
    }
    const text='还记得“Cedar”吗？',turnId=f.add(text,{hours:0,extra:{author:'user',quotes:quoted?[{id:quoted}]:[]}});
    for(const [role,content] of [['A','Cedar private Tuesday'],['B','Cedar other role']]){
      const ref=f.service.bind('owner',randomUUID(),role,Date.now()+300000,1);
      const request=randomUUID();
      await f.service.handle('owner',ref,{action:'writeNote',request,title:'Example',category:3,content,folder:'',tags:[]});
      f.db.prepare("UPDATE memory_entities SET value=json_set(value,'$.created',?,'$.pinned',json('true')) WHERE id=?")
        .run(Date.parse('2026-01-01'),'material-'+request);
    }
    if(paging)for(const content of ['Cedar Wednesday','Cedar Friday','Oak Thursday']){
      await f.action({action:'writeNote',request:randomUUID(),title:'Example',category:3,content,folder:'',tags:[]});
    }
    const calls=[],packets=[];
    const search=f.service.searchSpace.bind(f.service);
    f.service.searchSpace=(role,query,check,mode,...rest)=>{
      calls.push([packets.length,role,query,mode]);
      return search(role,query,check,mode,...rest);
    };
    const automatic=t.mock.method(f.service,'recall');
    const app=Fastify(),repository=new ConfigRepository(':memory:');
    t.after(async()=>{await app.close();repository.close()});
    const base='https://provider.example/v1/',protocol='openai-compatible';
    repository.approve(base,0);
    repository.activate(repository.save({base,key:'fixture-key',label:'Synthetic',model:'test',protocol,parameters:{}},1),2);
    const transport=async(_,req)=>{
      packets.push(JSON.parse(Buffer.from(req.body)));
      const name='recall_character_memory',args=ranked?{query:'Cedar*Tuesday',threshold:0.1,limit:1}:dated?{startTime:'2026-01-01',endTime:'2026-01-01'}:{query:'Cedar'};
      const tool=(workflow||mode==='continuation')&&packets.length===1;
      const steps=[{id:'lookup',name,arguments:paging?{query:'Cedar',limit:1}:args}];
      if(paging)for(const id of ['next','third','empty']){
        steps.push({id,name,arguments:{limit:1},bind:[{from:steps.at(-1).id,path:'snapshotId',parameter:'snapshotId'}]});
      }
      const body=mock(protocol,false,tool,false,{id:'read',name:workflow?'run_private_workflow':name,
        args:workflow?{steps}:args,text:JSON.stringify({reply:'Okay.'})});
      return new Response(body,{headers:{'content-type':'application/json'}});
    };
    registerPrivateChat(app,{authorize:()=> 'owner'},repository,transport,{},undefined,undefined,f.service,
      ...Array(15).fill(undefined),()=>true,undefined,undefined,undefined,f.repo.conversations,f.repo,mode!=='continuation');
    const attemptId=randomUUID();
    const now=new Date(),capturedAt=now.toISOString();
    const time=dated?{capturedAt,localDate:capturedAt.slice(0,10),localTime:capturedAt.slice(11,16),
      weekday:now.toLocaleDateString('en-US',{weekday:'long',timeZone:'UTC'}),utcOffsetMinutes:0}:undefined;
    const response=await app.inject({url:'/api/v1/b2/private-chat',method:'POST',payload:{
      turnId,attemptId,stream:false,memory:{...f.ref,message:turnId},context:{history:1,time},
      ...(mode!=='plain'&&{chatSource:{role:'A',id:turnId}}),input:{current:{id:turnId,text},history:[]}
    }});
    assert.equal(response.statusCode,200,response.body);
    assert.equal(automatic.mock.callCount(),0);
    assert.doesNotMatch(JSON.stringify(packets[0].messages),/private Tuesday|other role/);
    assert.doesNotMatch(JSON.stringify(packets)+response.body,/other role/);
    assert.equal(packets.length,mode==='continuation'?2:1);
    if(mode==='context'){
      const content=packets[0].messages.map(m=>m.content).join('\n');
      assert.match(content,/Mint tea preference/);
      assert.match(content,/Answer to Quoted original/);
      assert.match(content,/Earlier journey[\s\S]*First suffix[\s\S]*Answer to First suffix[\s\S]*Second suffix[\s\S]*Answer to Second suffix/);
      assert.doesNotMatch(content,/Superseded raw turn/);
      assert.deepEqual(calls,[]);
      return;
    }
    if(mode==='plain'||mode==='denied'){
      assert.deepEqual(calls,[]);
      assert.equal(f.db.prepare('SELECT count(*) AS n FROM memory_recall_logs').get().n,0);
      if(mode==='denied')assert.doesNotMatch(JSON.stringify(packets[0].tools??[]),/recall_character_memory/);
      return;
    }
    assert.match(JSON.stringify(packets[0].tools),/recall_character_memory/);
    assert.deepEqual(calls,dated?[]:[[1,'A',ranked?'Cedar*Tuesday':'Cedar','manual']]);
    if(!limited)assert.match(workflow?response.body:JSON.stringify(packets[1].messages),/Cedar private Tuesday/);
    if(paging){
      const pages=['Cedar private Tuesday','Cedar Wednesday','Cedar Friday'].filter(text=>response.body.includes(text));
      assert.equal(pages.length,limited?1:3);
      assert.doesNotMatch(response.body,/Oak Thursday/);
      assert.match(JSON.stringify(packets[0].tools),/recall_character_memory.snapshotId -> recall_character_memory.snapshotId/);
    }
    const reply=f.add('Okay.',{author:'char',turn:turnId,hours:0});
    f.db.prepare('UPDATE messages SET attempt_id=? WHERE id=?').run(attemptId,reply);
    const inspect=()=>f.action({action:'turn',message:reply});
    if(limited){
      const {items}=await inspect();
      assert.equal(items.length,1);
      assert.ok(response.body.includes(items[0].text));
    }else if(paging)assert.deepEqual((await inspect()).items.map(i=>i.text).sort(),['Cedar Friday','Cedar Wednesday','Cedar private Tuesday']);
    else assert.deepEqual((await inspect()).items,[{title:'Example',text:'Cedar private Tuesday'}]);
    f.configure({read:false});
    assert.deepEqual((await inspect()).items,[]);
  });
}
