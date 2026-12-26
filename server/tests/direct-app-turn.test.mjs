import assert from 'node:assert/strict';
import {phoneReceipts} from './phone-receipts.mjs';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {runToolTurns} from '../dist/b1/tool-turns.js';
import {AgentBudget,AgentGate} from '../dist/core/agent-resources.js';
import {openPackages} from '../dist/core/app-mcp.js';
import {directAppPackages} from '../dist/core/tool-selection.js';
import {createB2} from '../dist/b2/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {registerAppToolPolicy} from '../dist/core/app-tool-policy.js';
import {BrowserToolBridge,registerBrowserToolBridge} from '../dist/core/browser-tool-bridge.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';
import {mock} from './sdk-provider.mjs';

const names=['generate_character_diary','place_shopping_order','browse_shopping','send_shopping_gift','read_shopping_orders','place_takeout_order','manage_shared_garden'];
const writeNames=['place_shopping_order','send_shopping_gift','place_takeout_order','manage_shared_garden'];
const tools=names.map(name=>({name,description:'Synthetic app operation',inputSchema:{type:'object',properties:{}},validateArguments:()=>true}));
const input=text=>({current:{text},history:[]});
const order={status:'ok',orderId:'synthetic-order',title:'Synthetic mug',cents:6900};

test('relevant initial packages never add a grant or persist an inferred package',async()=>{
  assert.ok(directAppPackages(input('帮我买个杯子')).includes('presents'));
  assert.ok(directAppPackages(input('帮我点外卖')).includes('meals'));
  assert.ok(directAppPackages(input('帮我给花园浇水')).includes('garden'));
  assert.deepEqual(directAppPackages(input('你好')),[]);
  assert.deepEqual(directAppPackages(input('不要再查了')),[]);
  const active=new Set(),executed=[];
  const p=openPackages(tools,active,async calls=>{executed.push(...calls);return []},[],false,['presents']);
  assert.deepEqual(p.offer(['browse_shopping']).map(t=>t.name),['browse_shopping']);
  await assert.rejects(p.run([{name:'send_shopping_gift',arguments:{},callId:'blocked'}],new AbortController().signal));
  assert.deepEqual(executed,[]);
  assert.deepEqual([...active],[]);
});

function harness(steps,{receipt=order,singlePass=false}={}){
  const packets=[],executed=[],active=new Set(),controller=new AbortController();
  const budget=new AgentBudget({...new AgentGate().limits,modelCalls:5},controller,true,0,true);
  const transport=async(_url,init)=>{
    const body=JSON.parse(init.body);packets.push(body);
    const n=packets.length,step=steps[n-1];
    if(step){
      const batch=Array.isArray(step)?step:[step];
      assert.ok(batch.every(call=>body.tools?.some(t=>t.function.name===call.name)));
      return Response.json({choices:[{finish_reason:'tool_calls',message:{tool_calls:batch.map((call,i)=>({id:'id-'+n+'-'+i,type:'function',function:{name:call.name,arguments:JSON.stringify(call.args??{})}}))}}]});
    }
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({reply:'Done'})}}]});
  };
  const run=async()=>{
    try{return await runToolTurns({protocol:'openai-compatible',url:new URL('https://fixture.invalid/v1'),model:'fixture',key:'fixture',stream:false,
      signal:controller.signal,messages:[{role:'system',content:'Synthetic test'},{role:'user',content:'Buy me a mug'}],transport,
      singlePass,agentBudget:budget,replyBudget:budget,initialPackages:['presents','meals','garden','diary'],actionReplies:[...writeNames,'generate_character_diary']},tools,async entries=>{
      budget.batch(entries);
      executed.push(...entries.map(c=>c.name));
      return entries.map(c=>{const value=c.name==='browse_shopping'?{status:'ok',rows:[]} :receipt;budget.result(value);return {callId:c.callId,value};});
    },()=>{},{},()=>names,active);}
    finally{budget.close();}
  };
  return {run,packets,executed,active,budget};
}
test('Single-pass execution never uses spare model capacity to rephrase a receipt',async()=>{
  for(const receipt of [order,{status:'unavailable'}]){
    const h=harness([{name:'place_shopping_order'}],{singlePass:true,receipt});
    const answer=JSON.parse(await h.run());
    assert.equal(h.budget.diagnostics().modelLimit,5);
    assert.equal(h.budget.diagnostics().modelCalls,1);
    assert.equal(h.packets.length,1);
    assert.ok(!h.packets[0].tools.some(t=>t.function.name==='use_package'));
    assert.deepEqual(h.executed,['place_shopping_order']);
    assert.equal(answer.reply,receipt===order?'Done.':'I could not confirm that the action succeeded. Please check the app.');
  }
});

for(const [name,receipt] of writeNames.map(name=>[name,name==='manage_shared_garden'?{status:'ok',task:'water'}:order])){
  test(name+' returns prewritten natural reply in one model request only after successful receipt',async()=>{
    const h=harness([{name,args:{replyAfterSuccess:'I did it for you.'}}],{receipt});
    assert.equal(JSON.parse(await h.run()).reply,'I did it for you.');
    assert.equal(h.packets.length,1);
    assert.deepEqual(h.executed,[name]);
    assert.deepEqual([...h.active],[]);
  });
}
test('a non-successful action receipt never displays the proposed success reply or incurs another bill',async()=>{
  const h=harness([{name:'place_shopping_order',args:{replyAfterSuccess:'I placed it.'}}],{receipt:{status:'unavailable'}});
  assert.match(JSON.parse(await h.run()).reply,/could not confirm/);
  assert.equal(h.packets.length,1);
  assert.deepEqual(h.executed,['place_shopping_order']);
});
test('a conditional terminal reply cannot be mixed with another action',async()=>{
  const h=harness([[{name:'place_shopping_order',args:{replyAfterSuccess:'Success'}},{name:'place_takeout_order',args:{}}]]);
  await assert.rejects(h.run(),{code:'invalid_tool_arguments'});
  assert.deepEqual(h.executed,[]);
});
test('real managed budget permits further necessary operations without the former business-round ceiling',async()=>{
  const h=harness([{name:'browse_shopping'},{name:'browse_shopping'},{name:'read_shopping_orders'},{name:'send_shopping_gift',args:{replyAfterSuccess:'Done'}}]);
  assert.equal(JSON.parse(await h.run()).reply,'Done');
  assert.equal(h.packets.length,4);
  assert.deepEqual(h.executed,['browse_shopping','browse_shopping','read_shopping_orders','send_shopping_gift']);
});
test('a non-terminal action may continue as needed; final summary is not forced after a receipt',async()=>{
  const h=harness([{name:'place_shopping_order'},{name:'read_shopping_orders'}]);
  assert.equal(JSON.parse(await h.run()).reply,'Done');
  assert.equal(h.packets.length,3);
  assert.deepEqual(h.executed,['place_shopping_order','read_shopping_orders']);
});

for(const sample of [
  {name:'expedite_shopping_gift',text:'我的包裹立即送达',scope:'shopping.order',args:{onlyPending:true},receipt:{status:'ok'},
    personal:{},expect:/onlyPending/},
  {name:'place_shopping_order',text:'帮我买个杯子，立即送达',scope:'shopping.order',args:{product:'mug',deliverNow:true},receipt:{...order,delivered:true},
    personal:{catalog:{tools:['place_shopping_order'],prices:{mug:6900},products:[{id:'mug',title:'杯子'}]}},expect:/deliverNow/},
  {name:'send_shopping_gift',text:'送我 Travel pen，立即送达',scope:'shopping.order',args:{productName:'Travel pen',deliverNow:true},receipt:{...order,title:'Travel pen',delivered:true},
    personal:{},expect:/deliverNow/},
  {name:'place_shopping_order',text:'帮我买个杯子',scope:'shopping.order',args:{product:'mug'},receipt:order,
    personal:{catalog:{tools:['place_shopping_order'],prices:{mug:6900},products:[{id:'mug',title:'燕麦色保温杯'},{id:'fake',title:'UNGRANTED_CATALOG_ITEM'}]}},
    expect:/燕麦色保温杯/},
  {name:'send_shopping_gift',text:'帮我购买 Travel pen 作为礼物',scope:'shopping.order',args:{productName:'Travel pen'},receipt:{...order,title:'Travel pen'},
    personal:{},expect:/exact saved product/},
  {name:'send_takeout_gift',text:'帮我点外卖 Scone',scope:'takeout.order',args:{dishName:'Scone',shopName:'TestCafe'},receipt:{...order,title:'Scone'},
    personal:{},expect:/exact saved product or menu item/},
  {name:'place_takeout_order',text:'帮我点外卖',scope:'takeout.order',args:{dish:'soy-milk'},receipt:{...order,title:'Soy milk',cents:850},
    personal:{catalog:{tools:['place_takeout_order'],prices:{'soy-milk':850},meals:[{id:'soy-milk',title:'豆浆'}]}},expect:/豆浆/},
  {name:'manage_shared_garden',text:'帮我给花园浇水',scope:'garden.read',args:{task:'prune'},receipt:{status:'ok',task:'prune'},
    personal:{coupleSpace:true,garden:['prune']},expect:/known garden task/}
]){
  test('account route '+sample.name+' verifies actual role tool receipt once, strips reply from original args',async t=>{
    const repository=new ConfigRepository(':memory:'),base='https://fixture.invalid/v1/',packets=[],operations=[];
    repository.approve(base,0);
    repository.activate(repository.save({base,key:'test-only',label:'Synthetic',model:'fixture',protocol:'openai-compatible',parameters:{}},1),2);
    const transport=async(_url,init)=>{
      const body=JSON.parse(init.body);packets.push(body);
      assert.equal(packets.length,1);
      const tool=body.tools?.find(t=>t.function.name===sample.name);
      assert.ok(tool);
      assert.ok(tool.function.parameters.properties.replyAfterSuccess);
      assert.match(body.messages[0].content,sample.expect);
      assert.doesNotMatch(body.messages[0].content,/UNGRANTED_CATALOG_ITEM/);
      return new Response(mock('openai-compatible',true,true,false,{name:sample.name,id:'action-1',args:{...sample.args,replyAfterSuccess:'I did it for you.'}}),{headers:{'content-type':'text/event-stream'}});
    };
    const bootstrap='synthetic-shopping-fixture-123456789',port=8765;
    const app=createB2({port,bootstrap,repository,transport,core:{register(host,access,headers){
      const saved=phoneReceipts('a');
      const grants={accountTools:true,read:role=>role==='a'?[sample.scope]:[],receipt:saved.receipt};
      const policy=registerAppToolPolicy(host,access,false,undefined,undefined,undefined,false,false,undefined,false,undefined,grants);
      const bridge=new BrowserToolBridge(policy,false);
      registerBrowserToolBridge(host,access,bridge);
      const begin=bridge.begin.bind(bridge);
      bridge.begin=(owner,connectionId,stamp,signal,emit)=>begin(owner,connectionId,stamp,signal,async(event,data)=>{
        operations.push({name:data.toolName,args:data.arguments});
        assert.equal(event,'tool_request');
        const {operationId,turnId,attemptId,toolCallId,permissionRevision}=data;
        await emit(event,data);
        saved.record(data,sample.receipt);
        await bridge.accept(owner,{connectionId,operationId,turnId,attemptId,toolCallId,permissionRevision,result:{status:'success',value:sample.receipt}});
      });
      registerPrivateChat(host,access,repository,transport,headers,undefined,bridge,
        // This fixture models the previous phone contract without host-side reads.
        undefined,...Array(17).fill(undefined),()=>true,undefined,undefined,undefined,false);
    }}});
    t.after(()=>app.close());
    const host='127.0.0.1:'+port,origin='http://'+host;
    const session=await app.inject({method:'POST',url:'/api/v1/b2/session',headers:{host,origin,authorization:'Bearer '+bootstrap}});
    assert.equal(session.statusCode,200,session.body);
    const headers={host,origin,cookie:session.headers['set-cookie'].split(';')[0],'x-snow-csrf':session.json().csrf};
    const post=async(path,payload)=>{
      const r=await app.inject({method:'POST',url:'/api/v1/b2'+path,headers,payload});
      assert.equal(r.statusCode,200,r.body);
      return r.json();
    };
    const {reference}=await post('/app-tools/bindings/resume',{clientInstanceId:randomUUID(),roleRef:'a'});
    const {connectionId}=await post('/app-tools/bridge/connections',reference);
    const response=await app.inject({method:'POST',url:'/api/v1/b2/private-chat',headers,payload:{
      stream:true,toolConnectionId:connectionId,turnId:randomUUID(),attemptId:randomUUID(),
      input:{history:[],current:{text:sample.text}},context:{},personal:{mcp:true,...sample.personal}
    }});
    assert.equal(response.statusCode,200,response.body);
    const frames=response.body.trim().split(/\n\n/).map(f=>JSON.parse(f.split('data: ')[1]));
    assert.equal(frames.at(-1).code,undefined,response.body);
    assert.deepEqual(frames.at(-1).reply.bubbles,['I did it for you.']);
    assert.equal(frames.at(-1).calls,1);
    assert.equal(packets.length,1);
    assert.deepEqual(operations,[{name:sample.name,args:sample.args}]);
  });
}

import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {shopNoteTools} from '../dist/core/shop-note-tools.js';

test('direct-name interfaces accept exactly one selector, retain original refs and distinguish missing receipts',()=>{
  const shop=shopNoteTools.find(t=>t.name==='send_shopping_gift');
  const meal=shopNoteTools.find(t=>t.name==='send_takeout_gift');
  const ref=randomUUID();
  for(const [tool,key] of [[shop,'productName'],[meal,'dishName']]){
    assert.equal(tool.input.safeParse({ref}).success,true);
    assert.equal(tool.input.safeParse({[key]:'Test'}).success,true);
    assert.equal(tool.input.safeParse({ref,[key]:'Test'}).success,false);
    assert.equal(tool.input.safeParse({}).success,false);
    assert.equal(tool.output.safeParse({status:'unavailable'}).success,true);
  }
  assert.equal(meal.input.safeParse({ref,shopName:'TestCafe'}).success,false);
});

test('actual phone named-gift handler resolves current role catalog without a search or selecting an ambiguous item',async()=>{
  const html=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
  const code=html.slice(html.indexOf('function uniqueNamedGift('),html.indexOf('async function shopPlaceOrder('));
  const turnId=randomUUID(),state={user:{nickname:'Synthetic'},messages:[{author:'user',role:'a',turnId,text:'帮我买个礼物'}],
    shopping:{orders:[],recommendations:{a:[{id:'p1',title:'Travel pen',description:'Blue',category:'Stationery',cents:500},
      {id:'p2',title:'Duplicate',cents:700},{id:'p3',title:'Duplicate',cents:800}],b:[{id:'b1',title:'Other role only',cents:200}]}},wallet:{ledger:[]},deliveryOrders:{}};
  const stores=[{name:'Cafe A',category:'Food',menu:[['Scone','Fresh',8]]},{name:'Cafe B',category:'Food',menu:[['Scone','Fresh',9]]}];
  let writes=0;
  const context={state,roleId:'a',page:'chat',document:{hidden:false},outstandingSaves:0,pendingStateSave:false,saveVersion:1,
    legacyStore:{requireCurrent:async()=>{}},voiceAddressText:zh=>zh,TextEncoder,uuid:randomUUID,appToolText:(s,max)=>s.slice(0,max),
    shopCatalog:[],deliveryShops:stores,deliveryName:i=>stores[i].name,deliveryStore:i=>stores[i],
    deliveryCart:i=>({packing:0,fee:0,total:stores[i].menu[0][2],minutes:5,items:[{name:'Scone'}]}),giftMenu:new Map(),
    declinesSpending:text=>text.includes('不要'),deliveryOrder:id=>state.deliveryOrders[id],startDelivery:()=>{},shopDeliveryMs:1000,
    shopDeliveredStage:2,shopDeliveryStage:o=>o.notifiedAt?2:0,rolePosting:()=>({}),commitAppToolFields:async fields=>{writes++;Object.assign(state,fields);}};
  runInNewContext(code+';globalThis.registerGiftTools=registerShopNoteTools;',context);
  const guard=()=>{};guard.permit=async()=>{};
  const handlers=new Map();
  context.registerGiftTools(handlers,'a',turnId);
  const run=(name,args)=>handlers.get(name)[1](args,AbortSignal.timeout(2000),guard);
  for(const productName of ['Other role only','Duplicate','Missing']){
    assert.equal((await run('send_shopping_gift',{productName})).status,'unavailable');
  }
  assert.equal(writes,0);
  assert.equal((await run('send_shopping_gift',{productName:'travel pen'})).status,'ok');
  assert.equal(writes,1);
  assert.equal(state.shopping.orders.length,1);
  assert.equal(state.shopping.orders[0].lines[0].title,'Travel pen');
  assert.equal(state.messages.at(-1).shopOrderId,state.shopping.orders[0].id);
  await assert.rejects(run('send_shopping_gift',{productName:'Travel pen'}),/already_recorded/);
  assert.equal(writes,1);
  const mealTurn=randomUUID();state.messages.push({author:'user',role:'a',turnId:mealTurn,text:'帮我点外卖'});
  context.registerGiftTools(handlers,'a',mealTurn);
  assert.equal((await run('send_takeout_gift',{dishName:'Scone'})).status,'unavailable');
  assert.equal(writes,1);
  assert.equal((await run('send_takeout_gift',{dishName:'Scone',shopName:'Cafe B'})).status,'ok');
  assert.equal(writes,2);
  assert.equal(state.deliveryOrders['gift-'+mealTurn].shop,'Cafe B');
  assert.equal(state.messages.at(-1).deliveryOrderId,'gift-'+mealTurn);
  const first=state.shopping.orders[0];
  state.shopping.orders.push({...first,id:'another',roleId:'a'},{...first,id:'other-role',roleId:'b'});
  assert.equal((await run('expedite_shopping_gift',{onlyPending:true})).status,'unavailable');
  assert.equal(writes,2);
  state.shopping.orders.splice(1,1);
  assert.equal((await run('expedite_shopping_gift',{onlyPending:true})).status,'ok');
  assert.equal(writes,3);
  assert.ok(state.shopping.orders[0].notifiedAt);
  assert.equal(state.shopping.orders[1].notifiedAt,undefined);
  assert.equal((await run('expedite_shopping_gift',{onlyPending:true})).status,'unavailable');
  assert.equal(writes,3);
});

test('Explicit app requests expose their matching package immediately without broadening general chat',()=>{
  for(const [topic,text] of Object.entries({
    game:'来一局酒局',calls:'给我打电话',communication:'换个头像',meals:'外卖订单',presents:'包裹立即送达',habits:'今日步数',
    theme:'换个聊天背景',calendar:'查日历',activity:'今天的日程',garden:'给花园浇水',music:'一起听歌',forum:'论坛发帖',
    moments:'看看朋友圈',reading:'共读进度',notes:'写备忘录',diary:'写日记',relationship:'收藏这条消息',
    wallet:'转账',phone:'查看手机快照',memory:'你还记得吗'
  }))assert.ok(directAppPackages(input(text)).includes(topic),topic);
  assert.deepEqual(directAppPackages(input('今天很开心')),[]);
});
test('An immediate delivery needs its own verified delivery flag, not only an order number',async()=>{
  const h=harness([{name:'place_shopping_order',args:{deliverNow:true,replyAfterSuccess:'Already delivered.'}}]);
  assert.doesNotMatch(JSON.parse(await h.run()).reply,/Already delivered/);
  assert.equal(h.packets.length,1);
});
test('A saved daily result can finish without a second model request',async()=>{
  const h=harness([{name:'generate_character_diary',args:{day:'2026-12-25',replyAfterSuccess:'Written.'}}],{receipt:{status:'saved',day:'2026-12-25'}});
  assert.equal(JSON.parse(await h.run()).reply,'Written.');
  assert.equal(h.packets.length,1);
});

test('After discovery and two shopping reads, a managed turn can still send one gift and return its reply',async()=>{
  const controller=new AbortController();
  const budget=new AgentBudget({...new AgentGate().limits,modelCalls:5},controller,true,0,true);
  const calls=[],requests=[];
  const script=[['use_package',{packages:['presents']}],['read_shopping_orders',{}],
    ['browse_shopping',{}],['send_shopping_gift',{productName:'Mug',deliverNow:true,replyAfterSuccess:'It arrived.'}]];
  const transport=async(_,init)=>{
    const [name,args]=script[requests.length];
    const packet=JSON.parse(init.body);
    assert.ok(packet.tools.some(t=>t.function.name===name));
    requests.push(packet);
    return Response.json({choices:[{finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[
      {id:'step'+requests.length,type:'function',function:{name,arguments:JSON.stringify(args)}}]}}]});
  };
  try{
    const output=await runToolTurns({url:new URL('https://fixture.invalid/v1'),model:'synthetic',key:'test-only',stream:false,
      messages:[{role:'system',content:'Use verified results.'},{role:'user',content:'A surprise.'}],
      signal:controller.signal,transport,initialPackages:[],agentBudget:budget,replyBudget:budget,actionReplies:writeNames},
    tools,async batch=>{
      budget.batch(batch);
      calls.push(...batch);
      return batch.map(c=>({callId:c.callId,value:c.name==='send_shopping_gift'?{...order,delivered:true}:{status:'ok',rows:[]}}));
    },()=>{},{},()=>names,new Set(),batch=>budget.batch(batch));
    assert.deepEqual(JSON.parse(output),{reply:'It arrived.'});
    assert.equal(requests.length,4);
    assert.deepEqual(calls.map(c=>c.name),['read_shopping_orders','browse_shopping','send_shopping_gift']);
    assert.deepEqual(calls[2].arguments,{productName:'Mug',deliverNow:true});
  }finally{budget.close();}
});
