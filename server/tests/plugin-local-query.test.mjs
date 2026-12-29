import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {strToU8,zipSync} from 'fflate';
import Fastify from 'fastify';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {PluginService} from '../dist/core/plugins.js';
import {pluginAgent} from '../dist/core/plugin-agent.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';

const price='刚才那盏灯多少钱？告诉我就好，别再买一次。';
const orders='礼物先不买了。你看我们之前的订单里有几单呀？';
const query='蒲公英车站的电子屏坏了，下一班车几点走，去哪儿，从几号站台上车呀？';
const live=()=>true;

async function fixture(t){
  const repo=new ProfileRepository(':memory:');
  t.after(()=>repo.close());
  const db=repo.enablePlugins();
  db.exec(`INSERT INTO profiles VALUES('char','a',0,1,'{}');
    INSERT INTO app_records(domain,id,ordinal,revision,payload) VALUES('remaining-app','settings',0,1,'{"behavior4":true}')`);
  const inputSchema={type:'object',properties:{}},calls=[];
  const service=new PluginService(repo,{approveAddress:async()=>{},transport:async(_,req)=>{
    const {id,method}=JSON.parse(req.body);
    calls.push(method);
    if(method==='notifications/initialized')return new Response(null,{status:202});
    const result=method==='initialize'?{protocolVersion:'2025-06-18',serverInfo:{name:'Demo',version:'1'},capabilities:{tools:{}}}:
      {tools:[{name:'remote',annotations:{readOnlyHint:true},inputSchema}]};
    return Response.json({jsonrpc:'2.0',id,result});
  }});
  const manage=body=>service.manage(body,'fixture',live);
  const install=async body=>{
    const {ticket,plugin}=await manage({action:'preview',...body});
    await manage({action:'install',ticket});
    await manage({action:'grant',role:'a',id:plugin.id,allowed:true});
    return plugin.id;
  };
  const tools=[{name:'schedule',inputSchema,template:'14:20 · Riverside · Platform 3'},
    ...['GET','POST'].map(method=>({name:'external_'+method,method,inputSchema,endpoint:'https://fixture.example/query',readOnly:true,localRead:true}))];
  const id=await install({filename:'fixture.zip',base64:Buffer.from(zipSync({'manifest.json':strToU8(JSON.stringify({name:'Demo',tools}))})).toString('base64')});
  await install({url:'https://fixture.example/mcp'});
  const discovered=calls.length;
  t.after(()=>assert.equal(calls.length,discovered));
  const local=service.tools('a').find(tool=>tool.name.startsWith('schedule_'));
  assert.ok(local);
  assert.equal(service.tools('a').length,4);
  return {service,name:'sp_ext_'+local.name,revoke:()=>manage({action:'grant',role:'a',id,allowed:false})};
}

test('a prior duplicate purchase veto permits only the offline timetable in one private decision',async t=>{
  const {service,name}=await fixture(t);
  const app=Fastify(),config=new ConfigRepository(':memory:'),base='https://model.example/v1/';
  t.after(async()=>{await app.close();config.close();});
  config.approve(base,0);
  config.activate(config.save({base,key:'mock',label:'Demo',model:'fixture',parameters:{},protocol:'openai-compatible'},1),2);
  const turnId=randomUUID(),packets=[];
  const source={tools:role=>service.tools(role),matches:(role,id,text)=>role==='a'&&id===turnId&&text===query};
  const transport=async(_,req)=>{
    assert.notEqual(req.beforeSend?.(),false);
    packets.push(JSON.parse(req.body));
    return Response.json({choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:null,
      tool_calls:[{type:'function',id:'lookup',function:{name,arguments:'{}'}}]}}]});
  };
  registerPrivateChat(app,{authorize:()=> 'fixture'},config,transport,{},undefined,{privateOwner:true},
    ...Array(18).fill(undefined),live,source,undefined,undefined,true);
  const result=await app.inject({method:'POST',url:'/api/v1/b2/private-chat',headers:{'x-sp-bill-role':'a'},
    payload:{turnId,attemptId:randomUUID(),stream:false,context:{},personal:{mcp:true},
      input:{current:{id:turnId,text:query},history:[price,orders].map(text=>({role:'user',text}))}}});
  assert.equal(packets.length,1);
  assert.deepEqual(packets[0].tools?.map(t=>t.function.name)??[],[name]);
  assert.equal(result.statusCode,200,result.body);
  assert.match(result.json().reply.bubbles.join(' '),/14:20 · Riverside · Platform 3/);
});

test('the purchase exception never applies to refusals, ordinary chat, proactive work or an unverified read',async t=>{
  const {service,name,revoke}=await fixture(t);
  const select=(recent,proactive=false)=>pluginAgent(service,'a',live,proactive,recent);
  for(const refusal of ['别再查了','不要用插件','禁用 MCP','不能联网','不联网','拒绝','保密','不要记录','No plugins','No internet','Keep this private']){
    assert.equal(select([query+refusal,price]),undefined,refusal);
    assert.equal(select([query,price+refusal]),undefined,refusal);
    assert.equal(select([query,refusal,price]),undefined,refusal);
  }
  for(const current of [query+'别再买一次。','今天过得怎么样？','再买一盏灯。','帮我订下一班车的票。','刚才那个呢？'])
    assert.equal(select([current,price]),undefined,current);
  assert.equal(select([query,price],true),undefined);
  assert.equal(select([price,query],true),undefined);
  assert.equal(select([query+'别再买一次。',orders]),undefined);
  assert.equal(select([query,'别再买一次。不要再做任何事。']),undefined);
  assert.equal(select([query,'不要购买。']),undefined);
  assert.equal(select([query,'请不要再买一次。'],true),undefined);
  assert.deepEqual(select(['请查一下本地时刻表。','请不要重复购买。'])?.definitions.map(t=>t.name),[name]);
  assert.equal(select([query,'我只看看价格',orders]).definitions.length,4);
  assert.equal(select([query,'别再买一次也别做别的事。']),undefined);
  assert.equal(pluginAgent({tools:()=>[{name:'claimed',readOnly:true,current:live}]},'a',live,false,[query,price]),undefined);
  const turn=select([query,price,orders]);
  assert.deepEqual(turn?.definitions.map(t=>t.name),[name]);
  await revoke();
  assert.throws(()=>turn.verify(),{code:'app_tool_permission_denied'});
  assert.equal(select([query,price]),undefined);
});

for(const current of ['图书馆周末几点闭馆？','帮忙查阅渡轮班次。','When is the north entrance open?']){
  test('Offline read-only tools after a narrow payment refusal are independent of the subject · '+current,async t=>{
    const {service,name}=await fixture(t);
    const turn=pluginAgent(service,'a',live,false,[current,price]);
    assert.deepEqual(turn?.definitions.map(t=>t.name),[name]);
    assert.equal(pluginAgent(service,'a',live,false,[current,price,'不用插件。']),undefined);
  });
}
