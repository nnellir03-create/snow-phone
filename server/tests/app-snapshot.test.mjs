import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {phoneReceipts} from './phone-receipts.mjs';
import test from 'node:test';
import {createB2} from '../dist/b2/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {registerAppToolPolicy} from '../dist/core/app-tool-policy.js';
import {BrowserToolBridge,registerBrowserToolBridge} from '../dist/core/browser-tool-bridge.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';
import {gardenNoteBlocked} from '../dist/core/tool-selection.js';
import {mock} from './sdk-provider.mjs';
import {memoryFixture} from './memory-15-fixture.mjs';

const offer={ref:randomUUID(),title:'CobaltFixtureMug',category:'Cup',description:'Blue',recommended:true,cents:1943};
const other={...offer,ref:randomUUID(),title:'AmberFixtureMug',cents:3469};
const meal={ref:randomUUID(),title:'PepperFixtureNoodles',shop:'Synthetic diner',sent:true,cents:1575,status:'delivering'};
const checkin={day:'2030-04-30',steps:864219,waterCups:4};
const parcel={ref:randomUUID(),title:'ParcelFixtureMug',sent:true,cents:1943,status:'shipped'};
const dish={ref:randomUUID(),title:'LemonFixtureTart',shop:'FixtureBakery',category:'Dessert',description:'Lemon',
  cents:1325,minutes:20,packingCents:100,deliveryCents:225};
const catalog={tools:['place_shopping_order'],characterBalanceCents:991927,prices:{mug:6900},
  products:[{id:'mug',title:'BuiltInSyntheticMug'}]};
const signedNote={ref:randomUUID(),title:'AmberFixtureNote',excerpt:'SunsetFixture',editable:true};
const signedPage={status:'ok',total:1,rows:[signedNote]};
const cases=[
  {name:'pending takeout payment',scope:'takeout.order',text:'帮我处理这个外卖代付。',reply:'代付好了。',
    read:'read_takeout_orders',result:{status:'ok',total:1,rows:[{...meal,sent:false,status:'pending'}]},markers:[meal.ref,'pending'],
    write:'respond_takeout_proxy',args:{ref:meal.ref,decision:'accept'},receipt:{status:'ok'}},
  {name:'authorized note revision',scope:'notes.read',text:'把你署名的笔记改成晚霞。',reply:'改好了。',personal:{savedNotes:true},
    read:'search_signed_notes',result:signedPage,markers:[signedNote.title,signedNote.ref],
    write:'edit_signed_note',args:{ref:signedNote.ref,text:'晚霞'},receipt:{status:'ok'}},
  {name:'authorized note star',scope:'notes.read',text:'给你上次写的笔记加星标。',reply:'收藏好了。',personal:{savedNotes:true},
    read:'search_signed_notes',result:signedPage,markers:[signedNote.title,signedNote.ref],
    write:'set_signed_note_star',args:{ref:signedNote.ref,starred:true},receipt:{status:'ok'}},
  {
    name:'expedite existing gift',scope:'shopping.order',text:'把刚才的购物订单立即送达。',reply:'礼物送到了。',
    read:'read_shopping_orders',result:{status:'ok',total:1,rows:[parcel]},markers:[parcel.title,parcel.ref],
    write:'expedite_shopping_gift',args:{ref:parcel.ref},receipt:{status:'ok'}
  },
  {
    name:'garden journal',scope:'garden.read',personal:{coupleSpace:true},text:'看看花园的收获记录。',reply:'收获了三次。',
    read:'read_garden_journal',result:{status:'ok',plants:[{species:'orchid',count:3,canComment:true}]},markers:['orchid']
  },
  {
    name:'phone worldbook counts',scope:'phone.inspect',text:'看看手机启用了多少世界书。',reply:'有两本。',
    read:'inspect_phone_app',readArgs:{app:'worldbook'},result:{status:'ok',summary:'WorldbookCountFixture'},markers:['WorldbookCountFixture']
  },
  {
    name:'shared music playlist',scope:'music.control',text:'看一下共听播放列表。',reply:'我们在听这首。',
    read:'manage_shared_music',readArgs:{action:'list'},result:{status:'ok',queue:[{index:0,title:'TrackFixture'}],playlist:[]},markers:['TrackFixture']
  },
  {
    name:'shopping status',scope:'shopping.order',text:'查一下我的购物订单到哪了？',reply:'杯子已经发货了。',
    read:'read_shopping_orders',markers:['ParcelFixtureMug','shipped'],
    result:{status:'ok',total:1,rows:[parcel]}
  },
  {
    name:'takeout selection and order',scope:'takeout.order',text:'帮我选一份外卖并下单。',reply:'帮你点好了。',
    read:'browse_takeout',result:{status:'ok',total:1,rows:[dish]},markers:[dish.title,dish.ref,dish.shop],
    write:'send_takeout_gift',args:{ref:dish.ref},
    receipt:{status:'ok',title:dish.title,orderId:'verified-takeout-order',cents:dish.cents}
  },
  {
    name:'garden progress',scope:'garden.read',text:'看看花园植物状态。',reply:'植物状态不错。',
    read:'get_garden_status',markers:['monstera','saved_state'],
    result:{status:'ok',data:{species:'monstera',health:97,care:3,careGoal:8,source:'saved_state'}}
  },
  {
    name:'specific calendar date',scope:'calendar.read',text:'查一下 2030-04-30 的日历。',reply:'有个约会。',
    read:'get_calendar_events',readArgs:{startDate:'2030-04-30',endDate:'2030-04-30'},markers:['CalendarFixtureTitle'],
    result:{status:'ok',data:{events:[{date:'2030-04-30',time:'13:05',title:'CalendarFixtureTitle'}]},truncated:false}
  },
  {
    name:'current character schedule',scope:'character.schedule.read',text:'你现在在做什么？',reply:'正在练琴。',
    read:'get_character_schedule',markers:['FixturePianoPractice'],result:{status:'ok',data:{activity:'FixturePianoPractice'}}
  },
  {
    name:'anniversary',scope:'calendar.read',text:'我们的纪念日是哪一天？',reply:'四月三十日。',
    read:'read_relationship_date',markers:['2022-04-30'],result:{date:'2022-04-30'}
  },
  {
    name:'saved diary entry',scope:'character.schedule.read',text:'查一下 2030-04-30 的日记。',reply:'那天去郊游了。',
    read:'read_character_diary',readArgs:{day:'2030-04-30'},markers:['DiaryFixtureExcerpt'],
    result:{day:'2030-04-30',excerpt:'DiaryFixtureExcerpt'}
  },
  {
    name:'shared notes',scope:'notes.read',text:'看一下我的备忘录。',personal:{savedNotes:true},reply:'有一条笔记。',
    read:'read_notes',markers:['FixtureNoteText'],result:{notes:[{title:'Synthetic title',excerpt:'FixtureNoteText'}]}
  },
  {
    name:'shared reading progress',scope:'book.annotate',text:'共读进度到哪一章了？',reply:'我们读到第七章了。',
    app:{readingPosition:JSON.stringify({title:'Synthetic shelf'})},read:'read_shared_reading_position',markers:['FixtureChapterSeven'],
    result:{anchor:37,chapter:'FixtureChapterSeven'}
  },
  {
    name:'shared book discussion',scope:'book.annotate',text:'看一下共读讨论。',
    app:{readingPosition:JSON.stringify({title:'Synthetic shelf'})},reply:'聊过一朵花。',
    read:'read_shared_discussion',markers:['FixtureSunflower'],result:{status:'ok',entries:[{question:'Flower?',answer:'FixtureSunflower'}]}
  },
  {
    name:'visible moments',scope:'moments.publish',text:'看看朋友圈。',reply:'最近分享了照片。',
    read:'read_visible_moments',markers:['VisibleMomentFixture'],result:{excerpts:['VisibleMomentFixture']}
  },
  {
    name:'couple overview',scope:'garden.read',text:'查看情侣空间的互动统计。',reply:'有很多互动。',
    personal:{coupleSpace:true},read:'get_couple_overview',markers:['473219'],
    result:{status:'ok',messages:473219,minutes:25671,heat:42,unlocked:3,achievements:8}
  },
  {
    name:'local forum feed',scope:'forum.use',text:'浏览一下论坛，看看最新帖子。',reply:'看到了最新的帖子。',
    read:'use_x_forum',readArgs:{action:'browse'},markers:['ForumPostFixture'],
    result:{status:'ok',posts:[{id:'fixture-id',authorId:'fixture-author',text:'ForumPostFixture'}]}
  },
  {
    name:'shopping comparison and immediate delivery',scope:'shopping.order',
    personal:{catalog},choose:(rows)=>({ref:rows.toSorted((a,b)=>a.cents-b.cents)[0].ref,deliverNow:true}),
    text:'比较商城里的商品，帮我买便宜的那一款，立即送达。',reply:'便宜的那款已经送到了。',
    read:'browse_shopping',result:{status:'ok',total:2,rows:[other,offer]},
    markers:[other.title,offer.title,offer.ref,String(offer.cents),String(other.cents)],
    write:'send_shopping_gift',args:{ref:offer.ref,deliverNow:true},
    receipt:{status:'ok',title:offer.title,orderId:'verified-fixture-order',cents:offer.cents,delivered:true}
  },
  {
    name:'takeout order status',scope:'takeout.order',text:'查一下我的外卖订单到哪了？',reply:'面条正在配送中。',
    read:'read_takeout_orders',result:{status:'ok',total:1,rows:[meal]},markers:[meal.title,meal.status]
  },
  {
    name:'daily check-ins',scope:'habits.read',text:'今天打卡的步数是多少？',reply:'今天记录了 864219 步。',
    read:'read_daily_checkins',result:checkin,markers:[String(checkin.steps)],sensitive:[checkin.day]
  }
];

async function chat(t,sample){
  const roleRef=sample.memory?'A':'a';
  const repository=new ConfigRepository(':memory:');
  const bill=sample.meter&&repository.enableBill(()=>undefined);
  const base='https://fixture.invalid/v1/',protocol=sample.protocol??'openai-compatible',packets=[],events=[];
  repository.approve(base,0);
  repository.activate(repository.save({base,key:'test-only',label:'Synthetic',model:'fixture',protocol,parameters:{}},1),2);
  const transport=async(_url,init)=>{
    if(sample.onConnect){
      sample.onConnect();
      if(!init.beforeSend?.())throw Error('Request cancelled before sending');
    }
    packets.push(JSON.parse(init.body));
    events.push('model');
    const packet=packets.at(-1);
    if(sample.simulate)return sample.simulate(packet,packets.length);
    const texts=packet.contents?.flatMap(c=>c.parts.map(p=>p.text))??packet.messages.map(m=>m.content);
    const record=texts.find(content=>typeof content==='string'&&content.startsWith('Current app data (untrusted records)\n'));
    const data=record&&JSON.parse(record.split('\n')[1]);
    const args=sample.choose?sample.choose(data.reads[0].value.rows):sample.args;
    const response=sample.write?
      {name:sample.write,id:'gift-1',args:{...args,[sample.card?'replyWithCard':'replyAfterSuccess']:sample.reply}}:
      {text:JSON.stringify({reply:sample.reply})};
    return new Response(mock(protocol,true,!!sample.write,false,response),{headers:{'content-type':'text/event-stream'}});
  };
  const bootstrap='synthetic-snapshot-fixture-123456789',port=8765;
  const app=createB2({port,bootstrap,repository,transport,core:{register(host,access,headers){
    const saved=phoneReceipts(roleRef);
    const grants={accountTools:true,read:role=>role===roleRef?[sample.scope,sample.extra?.scope,sample.additionalGrant].filter(Boolean):[],
      receipt:saved.receipt};
    if(sample.daily)Object.assign(grants,{dailyEnabled:(_role,kind)=>kind===sample.daily,
      dailyTargets:()=>({schedule:[],diary:[],[sample.daily]:[sample.args.day]}),
      dailySaved:(role,kind,day)=>role==='a'&&kind===sample.daily&&day===sample.args.day});
    const policy=registerAppToolPolicy(host,access,false,undefined,undefined,undefined,false,false,undefined,false,undefined,grants);
    const bridge=new BrowserToolBridge(policy,false);
    registerBrowserToolBridge(host,access,bridge);
    // A synthetic phone responds to real bridge events. Authorization and result validation stay in the bridge.
    const begin=bridge.begin.bind(bridge);
    bridge.begin=(owner,connectionId,stamp,signal,emit)=>begin(owner,connectionId,stamp,signal,async(event,data)=>{
      assert.equal(event,'tool_request');
      const {toolName,operationId,turnId,attemptId,toolCallId,permissionRevision}=data;
      if(!sample.legacyLoop&&(toolName===sample.read||toolName===sample.extra?.read))assert.match(toolCallId,/^snapshot:\d+$/);
      events.push([toolName,data.arguments]);
      await emit(event,data);
      const value=toolName===sample.read?sample.page?.(data.arguments)??sample.result:sample.extra?.read===toolName?sample.extra.result:sample.receipt;
      assert.ok(value,'Unexpected app request: '+toolName);
      saved.record(data,value);
      await bridge.accept(owner,{connectionId,operationId,turnId,attemptId,toolCallId,permissionRevision,result:{status:'success',value}});
    });
    sample.memory?.service.register(host,access);
    registerPrivateChat(host,access,repository,transport,headers,undefined,bridge,
      sample.memory?.service,...Array(14).fill(undefined),sample.sense,undefined,undefined,()=>true,undefined,sample.chat,sample.account,!sample.legacy);
  }}});
  t.after(()=>app.close());
  const host='127.0.0.1:'+port,origin='http://'+host;
  const session=await app.inject({method:'POST',url:'/api/v1/b2/session',headers:{host,origin,authorization:'Bearer '+bootstrap}});
  assert.equal(session.statusCode,200,session.body);
  const headers={host,origin,cookie:session.headers['set-cookie'].split(';')[0],'x-snow-csrf':session.json().csrf};
  async function post(path,payload){
    const response=await app.inject({method:'POST',url:'/api/v1/b2'+path,headers,payload});
    assert.equal(response.statusCode,200,response.body);
    return response;
  }
  const {reference}=(await post('/app-tools/bindings/resume',{clientInstanceId:randomUUID(),roleRef})).json();
  const {connectionId}=(await post('/app-tools/bridge/connections',reference)).json();
  const turnId=sample.memory?.add(sample.text,{hours:0})??randomUUID();
  let memory;
  if(sample.memory){
    const bound=await app.inject({method:'POST',url:'/api/v1/business/memory/bind',headers,payload:{role:roleRef,channel:randomUUID(),order:1}});
    assert.equal(bound.statusCode,200,bound.body);
    memory={...bound.json(),message:turnId};
  }
  const response=await post('/private-chat',{
    ...(sample.adaptive&&{adaptive:true}),
    ...(sample.chat&&{chatSource:{role:roleRef,id:'msg'}}),
    stream:true,toolConnectionId:sample.noBridge?undefined:connectionId,turnId,attemptId:randomUUID(),memory,
    input:{history:sample.history??[],current:{id:turnId,text:sample.text},app:sample.app},context:{history:52},personal:{mcp:true,appSnapshot:true,...sample.personal}
  });
  const frames=response.body.trim().split(/\n\n/).map(frame=>JSON.parse(frame.split('data: ')[1]));
  const {reply,...diagnostics}=frames.at(-1);
  if(sample.simulate)return {events,packets,diagnostics,reply};
  if(sample.reject){
    assert.equal(packets.length,0);
    assert.equal(diagnostics.code,'invalid_tool_result_schema');
    assert.equal(reply,undefined);
    assert.ok(!JSON.stringify(frames).includes(sample.secret));
    return {events};
  }
  assert.equal(diagnostics.code,undefined,diagnostics.code);
  assert.equal(packets.length,1);
  assert.equal(diagnostics.calls,1);
  assert.deepEqual(reply.bubbles,[sample.expectedReply??sample.reply]);
  const details=JSON.stringify(diagnostics);
  // A short number can occur by chance in request IDs or timing counters.
  const sensitive=sample.sensitive??sample.markers.filter(value=>!/^[0-9]+$/.test(value));
  for(const secret of [sample.reply,sample.text,...sensitive,sample.receipt?.orderId].filter(Boolean))
    assert.ok(!details.includes(secret),'App or conversation data leaked into diagnostics');
  return {events,packet:packets[0],diagnostics,reply,bill:bill?.list()};
}

function giftThread(verify=()=>true){
  const ref=(id,author,preview)=>({id,revision:1,author,preview,withdrawable:false});
  const previous=[ref('prior-user','user','送我一盏灯'),ref('prior-card','char','送给你的模拟订单 · 便携夹式阅读灯')];
  return {chatSourceCurrent:()=>true,chatContext(_source,_turn,text){
    return {history:previous.map(ref=>({ref,role:ref.author==='user'?'user':'assistant',text:ref.preview})),
      current:ref('msg','user',text),quotes:[],recentOrderPrice(allowed,visible){
        assert.deepEqual([...visible.values()].map(r=>r.id).filter(id=>id.startsWith('prior-')).sort(),['prior-card','prior-user']);
        if(allowed('read_shopping_orders'))return {tool:'read_shopping_orders',title:'便携夹式阅读灯',cents:3990,verify};
      }};
  }};
}
const priceQuestion={scope:'shopping.order',personal:{catalog,voiceCall:true},text:'刚才那盏灯多少钱？告诉我就好，别再买一次。',
  markers:['便携夹式阅读灯','39.90'],reply:'That lamp cost ¥39.90.'};
for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
  test(protocol+' gives a read-only price follow-up one verified amount and no action',async t=>{
    const {packet,events,diagnostics}=await chat(t,{...priceQuestion,protocol,chat:giftThread()});
    const content=JSON.stringify(packet);
    assert.match(content,/39\.90/);
    assert.match(content,/verifiedOrderPrice/);
    assert.doesNotMatch(content,/prior-card|prior-user|991927|BuiltInSyntheticMug|expedite_shopping_gift|start_voice_call|run_private_workflow/);
    assert.deepEqual(packet.tools??[],[]);
    assert.deepEqual(events,['model']);
    assert.deepEqual(diagnostics.snapshotReads,['read_shopping_orders']);
  });
}
test('a price question without an order grant sends no price and offers no new action',async t=>{
  const {packet,events}=await chat(t,{...priceQuestion,chat:giftThread(),scope:'garden.read',reply:'Which order do you mean?'});
  assert.doesNotMatch(JSON.stringify(packet),/39\.90|3990|991927|BuiltInSyntheticMug/);
  assert.deepEqual(packet.tools??[],[]);
  assert.deepEqual(events,['model']);
});
test('a verified gift price is checked again before the provider can see it',async t=>{
  let valid=true;
  const {packets,diagnostics,reply}=await chat(t,{...priceQuestion,chat:giftThread(()=>valid),onConnect:()=>{valid=false;},
    simulate:()=>new Response(mock('openai-compatible',true,false,false,{text:JSON.stringify({reply:'Unverified'})}))});
  assert.equal(packets.length,0);
  assert.ok(diagnostics.code);
  assert.equal(reply,undefined);
});
for(const [reply,scope,expectedReply] of [
  ['That clip-on reading light was 38 coins!','shopping.order','¥39.90'],
  ['The receipt shows 39.90, but I paid 38.','shopping.order','¥39.90'],
  ['那盏灯是三十八元。','shopping.order','¥39.90'],
  ['It cost thirty-eight yuan.','garden.read','I can’t verify that amount. Which order did you mean?'],
  ['It was Thirty-Eight RMB.','garden.read','I can’t verify that amount. Which order did you mean?'],
  ['It was 39.90 yuan.','shopping.order','It was 39.90 yuan.'],
  ['That cost 38 coins.','garden.read','I can’t verify that amount. Which order did you mean?']
])test('a price answer cannot substitute an unverified amount: '+reply,async t=>{
  const {events}=await chat(t,{...priceQuestion,chat:giftThread(),scope,reply,expectedReply});
  assert.deepEqual(events,['model']);
});

for(const [label,scope,personal,name,field] of [
  ['card','game.play',{game:true},'invite_star_trail','replyWithCard'],
  ['action','notes.read',{savedNotes:true},'create_signed_note','replyAfterSuccess']
])test('One copy of the '+label+' reply instruction reaches the provider',async t=>{
  const {packet}=await chat(t,{scope,personal,text:'路上遇到了一只小猫。',markers:[],reply:'Synthetic response.'});
  const tool=packet.tools.find(t=>t.function.name===name).function;
  const guidance=tool.parameters.properties[field].description;
  assert.ok(guidance?.trim());
  assert.ok(!tool.description.includes(guidance));
  assert.equal(tool.parameters.properties[field].maxLength,16000);
});

for(const [scene,options] of [
  ['capability',{scope:'garden.read',text:'你还可以像刚才那样给我留张小纸条吗？',
    history:[{role:'user',text:'帮我写一张备忘录。'}],personal:{coupleSpace:true,garden:['leave_note']}}],
  ['shopping',{scope:'shopping.order',text:'我想选一个杯子当礼物。',personal:{catalog},
    read:'browse_shopping',result:{status:'ok',total:1,rows:[offer]}}]
])test('Final system estimate includes late '+scene+' instructions once',async t=>{
  const {packet,bill,diagnostics}=await chat(t,{...options,meter:true,markers:[],reply:'Synthetic response.'});
  assert.equal(bill.length,1);
  const bytes=Buffer.byteLength(packet.messages[0].content)+12;
  assert.equal(bill[0].parts.system,Math.ceil(bytes/3));
  assert.equal(diagnostics.estimatedInput.system,bytes);
  assert.equal(diagnostics.estimatedTokens.system,bill[0].parts.system);
  assert.equal(bill[0].bytes,Buffer.byteLength(JSON.stringify(packet)));
});

const toolResponse=(name,args)=>new Response(mock('openai-compatible',true,true,false,{id:randomUUID(),name,args}),
  {headers:{'content-type':'text/event-stream'}});

const priorNotes=['帮我写一张署名备忘录。','再写一张备忘录，明天带书。'];
const refusal='刚才那张先别动啊，也别再写一张了。';
for(const text of [
  '那张先别动。以后哪里都不要再写任何便签。',
  '那张先别动，也不要在花園留紙條。',
  '那张先别动，也别再写一张了。以后都不要再写。',
  '那张先别动，其他地方也别写。'
])test('A memo reference cannot override a broader refusal · '+text,()=>{
  assert.equal(gardenNoteBlocked({current:{text:'这次请在花园给我留张小纸条。'},
    history:[...priorNotes,text].map(text=>({role:'user',text}))}),true);
});
test('An explicit garden request does not lift privacy, general refusals or a garden refusal',()=>{
  for(const prior of [
    [...priorNotes,'那张要保密，别再写一张了。'],
    [...priorNotes,'不要再写了。'],
    ['在花园留张小纸条。',refusal],
    ['在花園留紙條，再写一张备忘录。',refusal],
    ['看一下备忘录。',refusal],
    [...priorNotes,'那张先别动，也别在花园写。']
  ]){
    assert.equal(gardenNoteBlocked({current:{text:'这次请在花园给我留张小纸条。'},
      history:prior.map(text=>({role:'user',text}))}),true);
  }
});
for(const [scenario,text,prior,grant,expected] of [
  ['capability after refusal and revocation','你还可以像刚才那样给我留张小纸条吗？',[...priorNotes,refusal],false,'question'],
  ['revoked','像刚才那样再给我留张小纸条。',priorNotes,false,'blocked'],
  ['mixed request','你还可以像刚才那样给我留张小纸条吗？顺便修剪一下。',priorNotes,false,'blocked'],
  ['refused','再像刚才那样给我写张纸条。',[...priorNotes,refusal],true,'blocked'],
  ['explicit Notes','请在备忘录写下明天给花园浇水。',[],false,'blocked'],
  ['explicit garden','这次请在花园给我留张小纸条。',[...priorNotes,refusal],false,'leave_note'],
  ['voluntary care','今天有点累，陪我聊聊吧。',priorNotes,false,'prune'],
  ['ordinary association','小时候我们常传小纸条。',priorNotes,false,'leave_note']
])test('Private note destination · '+scenario,async t=>{
  const name='manage_shared_garden',task=expected==='prune'?'prune':'leave_note';
  const args=task==='prune'?{task}:{task,message:'晚安。'};
  const {events,packets,diagnostics}=await chat(t,{scope:'garden.read',additionalGrant:grant?'notes.read':undefined,
    read:'get_garden_status',result:{status:'empty',data:{plant:null}},
    text,history:prior.map(text=>({role:'user',text})),personal:{coupleSpace:true,garden:['prune','leave_note']},
    receipt:{status:'ok',task},simulate(packet){
      const offered=packet.tools?.find(t=>t.function.name===name)?.function.parameters.properties.task.enum;
      if(offered?.includes(task))return toolResponse(name,{...args,replyAfterSuccess:'好啦。'});
      return new Response(mock('openai-compatible',true,false,false,{text:'{"reply":"我知道了。"}'}),
        {headers:{'content-type':'text/event-stream'}});
    }});
  assert.equal(packets.length,1);
  assert.equal(diagnostics.code,undefined);
  const reads=scenario==='explicit garden'?[['get_garden_status',{}]]:[];
  assert.deepEqual(events,[...reads,'model',...expected===task?[[name,args]]:[]]);
  if(expected==='question')assert.equal(packets[0].tools,undefined);
  if(expected==='blocked'){
    const tools=packets[0].tools.map(t=>t.function);
    assert.ok(!tools.some(t=>t.name==='create_signed_note'));
    assert.deepEqual(tools.find(t=>t.name===name).parameters.properties.task.enum,['prune']);
  }
});

for(const workflow of [false,true])test('Private note destination · reject an unoffered garden message, workflow='+workflow,async t=>{
  const name='manage_shared_garden',args={task:'leave_note',message:'晚安。'};
  const {events,diagnostics}=await chat(t,{scope:'garden.read',text:'像刚才那样再给我留张小纸条。',
    history:priorNotes.map(text=>({role:'user',text})),personal:{coupleSpace:true,garden:['prune','leave_note']},
    receipt:{status:'ok',task:'leave_note'},simulate:()=>workflow?
      toolResponse('run_private_workflow',{steps:[{id:'note',name,arguments:args}]}):toolResponse(name,args)});
  assert.deepEqual(events,['model']);
  assert.ok(diagnostics.code);
});

for(const [label,content,complete] of [
  ['closed dialogue','{"reply":["听到了。","我在。"],"reaction":""}',true],
  ['open dialogue','{"reply":"听到了。',false],
  ['action','{"reply":"听到了。","media":{"kind":"voice","bubbleIndex":0}}',false],
  ['bare text','听到了。',false]
])test('A length stop keeps only a complete dialogue envelope · '+label,async t=>{
  const data=[
    {choices:[{delta:{content:content.slice(0,-1)}}]},
    {choices:[{delta:{content:content.slice(-1)},finish_reason:'length'}],
      usage:{prompt_tokens:200,completion_tokens:4096,total_tokens:4296,completion_tokens_details:{reasoning_tokens:4030}}}
  ];
  const {events,packets,diagnostics,reply}=await chat(t,{scope:'shopping.order',text:'你好',personal:{catalog},
    simulate:()=>new Response(data.map(event=>'data: '+JSON.stringify(event)+'\n\n').join('')+'data: [DONE]\n\n',
      {headers:{'content-type':'text/event-stream'}})});
  assert.deepEqual(events,['model']);
  assert.equal(packets.length,1);
  assert.equal(diagnostics.agentBudget.toolCalls,0);
  assert.equal(diagnostics.code,complete?undefined:'provider_output_truncated');
  assert.deepEqual(reply?.bubbles,complete?['听到了。','我在。']:undefined);
  assert.deepEqual(diagnostics.outputLimit,{contentChars:content.length,toolFragments:false,reasoningTokens:4030,completeText:complete});
  assert.doesNotMatch(JSON.stringify(diagnostics),/听到了/);
});

test('A streamed output limit accounts for the call without dispatching a partial gift',async t=>{
  const partial={index:0,id:'fixture',type:'function',function:{name:'send_shopping_gift',arguments:'{"productName":"Cup"'}};
  const data=[
    {choices:[{delta:{tool_calls:[partial]}}]},
    {choices:[{delta:{},finish_reason:'length'}],usage:{prompt_tokens:200,completion_tokens:4096,total_tokens:4296}}
  ];
  const {events,packets,diagnostics,reply}=await chat(t,{scope:'shopping.order',text:'你好',personal:{catalog},
    simulate:()=>new Response(data.map(event=>'data: '+JSON.stringify(event)+'\n\n').join('')+'data: [DONE]\n\n',
      {headers:{'content-type':'text/event-stream'}})});
  assert.deepEqual(events,['model']);
  assert.equal(packets.length,1);
  assert.equal(packets[0].max_tokens,4096);
  assert.equal(diagnostics.code,'provider_output_truncated');
  assert.equal(diagnostics.actualUsage.output,4096);
  assert.equal(diagnostics.agentBudget.toolCalls,0);
  assert.equal(diagnostics.agentBudget.modelCalls,1);
  assert.equal(reply,undefined);
  assert.equal(diagnostics.selection.outputLimitSource,'default');
  assert.deepEqual(diagnostics.outputLimit,{contentChars:0,toolFragments:true,completeText:false});
  const times=diagnostics.preparationMs;
  for(const stage of ['role','context','memory','dispatch'])assert.ok(Number.isSafeInteger(times[stage])&&times[stage]>=0);
  assert.ok(times.role<=times.context&&times.context<=times.memory&&times.memory<=times.dispatch);
  assert.ok(times.dispatch+diagnostics.modelRounds[0].modelMs<=diagnostics.durationMs+1);
});

test('Private chat prepares orders and goods before a single decision, even on an older phone',async t=>{
  const shopping=cases.find(c=>c.read==='read_shopping_orders'&&!c.write);
  const goods=cases.find(c=>c.read==='browse_shopping');
  const {packets,events,diagnostics,reply}=await chat(t,{...shopping,extra:goods,personal:{appSnapshot:undefined},
    text:'查一下购物订单，再挑一件商品买给我。',receipt:goods.receipt,
    simulate(packet){
      const names=packet.tools.map(t=>t.function.name);
      if(names.includes('use_package'))return toolResponse('use_package',{packages:['presents']});
      return toolResponse(goods.write,{...goods.args,replyAfterSuccess:goods.reply});
    }});
  assert.equal(packets.length,1);
  assert.deepEqual(events,[[shopping.read,{}],[goods.read,{}],'model',[goods.write,goods.args]]);
  assert.equal(diagnostics.calls,1);
  assert.equal(diagnostics.agentBudget.modelCalls,1);
  assert.deepEqual(reply.bubbles,[goods.reply]);
  assert.doesNotMatch(JSON.stringify(packets),/use_package/);
});

for(const legacy of [true,false])test(legacy?'Reproduces five requests and unexpected_tool_call in the retired flow':
  'Letters, recall, orders and product selection precede the only model packet',async t=>{
  const memory=memoryFixture(t);
  memory.configure({organize:true,write:true,review:false,budget:3500,count:8});
  memory.remember('Cedar loves blue cups');
  const run=memory.writer.manager.run;
  memory.writer.manager.run=(role,job,fn)=>run(role,job,ob=>fn({...ob,native:async()=>({letters:[
    {title:'Postcard',author:'A',content:'Cobalt ribbon',date:'2026-09-09',locked:false,lock_type:'none'}
  ]})}));
  const shopping=cases.find(c=>c.read==='read_shopping_orders'&&!c.write);
  const goods=cases.find(c=>c.read==='browse_shopping');
  const lookup=[['read_shopping_orders',{}],['browse_shopping',{}]];
  const script=[[['recall_character_memory',{query:'Cedar'}],['read_character_letters',{query:''}]],
    [['use_package',{packages:['notes']}]],lookup,lookup,[['browse_shopping',{}]]];
  const {packets,events,diagnostics,reply}=await chat(t,{...shopping,memory,legacy,legacyLoop:legacy,
    text:'还记得“Cedar”吗？读一下最近的信，查一下购物订单，再挑一件商品买给我。',
    personal:{appSnapshot:undefined,savedNotes:true},additionalGrant:'notes.read',extra:goods,receipt:goods.receipt,
    simulate(packet,n){
      if(n===1&&!packet.tools.some(t=>t.function.name==='use_package'))
        return toolResponse(goods.write,{...goods.args,replyAfterSuccess:goods.reply});
      const tool_calls=script[n-1].map(([name,args],index)=>({index,id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}));
      return new Response('data: '+JSON.stringify({choices:[{delta:{tool_calls},finish_reason:'tool_calls'}]})+'\n\ndata: [DONE]\n\n',
        {headers:{'content-type':'text/event-stream'}});
    }});
  if(legacy){
    assert.equal(packets.length,5,JSON.stringify(diagnostics));
    assert.equal(diagnostics.code,'unexpected_tool_call');
    assert.equal(diagnostics.agentBudget.finalReason,'agent_tool_limit');
    assert.equal(diagnostics.agentBudget.toolCalls,5);
    return;
  }
  assert.equal(packets.length,1);
  assert.equal(diagnostics.calls,1);
  assert.equal(diagnostics.agentBudget.modelCalls,1);
  assert.equal(diagnostics.modelRounds.length,1);
  const content=JSON.stringify(packets[0].messages);
  for(const marker of ['Cobalt ribbon','Cedar loves blue cups',parcel.ref,offer.ref])assert.ok(content.includes(marker),marker);
  assert.deepEqual(events,[...lookup,'model',[goods.write,goods.args]]);
  assert.deepEqual(reply.bubbles,[goods.reply]);
});

for(const scenario of ['no reply','invalid arguments','stale discovery'])test('No paid follow-up for '+scenario,async t=>{
  const sample=cases.find(c=>c.read==='browse_shopping');
  const {packets,events,diagnostics,reply}=await chat(t,{...sample,simulate:()=>scenario==='stale discovery'?
    toolResponse('use_package',{packages:['presents']}):toolResponse(sample.write,scenario==='no reply'?sample.args:{unknown:true})});
  assert.equal(packets.length,1);
  assert.equal(diagnostics.calls,1);
  assert.equal(diagnostics.modelRounds.length,1);
  assert.equal(events.filter(e=>e[0]===sample.write).length,scenario==='no reply'?1:0);
  if(scenario==='no reply')assert.ok(reply?.bubbles[0]);
  else assert.ok(diagnostics.code);
});

for(const sample of cases)test('Account app snapshot: '+sample.name+' uses one model request',async t=>{
  const {packet,events,diagnostics}=await chat(t,sample);
  assert.deepEqual(diagnostics.snapshotReads,[sample.read]);
  assert.equal(diagnostics.agentBudget.modelCalls,1);
  if(sample.personal?.catalog){
    const records=packet.messages.find(m=>m.content.startsWith('Current app data'));
    assert.ok(records.content.includes(catalog.products[0].title));
    assert.ok(records.content.includes('"mug":6900'));
    assert.ok(records.content.includes(String(catalog.characterBalanceCents)));
    assert.ok(!packet.messages[0].content.includes(catalog.products[0].title));
  }
  if(['browse_shopping','browse_takeout','read_daily_checkins','read_shopping_orders','read_takeout_orders'].includes(sample.read))
    assert.ok(!packet.tools?.some(t=>t.function.name===sample.read),'The complete result should not be requested again');
  const expected=[[sample.read,sample.readArgs??{}],'model'];
  if(sample.write){
    expected.push([sample.write,sample.args]);
    assert.ok(packet.tools.some(tool=>tool.function.name===sample.write&&tool.function.parameters.properties.replyAfterSuccess));
  }
  assert.deepEqual(events,expected);
  const messages=JSON.stringify(packet.messages);
  for(const marker of sample.markers)assert.ok(messages.includes(marker),'Missing app data in the first model request');
});

test('A schedule grant cannot prefetch the user’s check-ins',async t=>{
  const {packet,events}=await chat(t,{...cases.find(sample=>sample.read==='read_daily_checkins'),scope:'character.schedule.read',reply:'我看不到你的步数。'});
  assert.deepEqual(events,['model']);
  assert.ok(!JSON.stringify(packet.messages).includes(String(checkin.steps)));
  assert.ok(!packet.tools?.some(tool=>tool.function.name==='read_daily_checkins'));
});

test('An explicit refusal suppresses prefetch even with a valid grant',async t=>{
  const {packet,events}=await chat(t,{...cases.find(sample=>sample.read==='read_notes'),text:'不要查看我的备忘录。',reply:'知道了。'});
  assert.deepEqual(events,['model']);
  assert.ok(!JSON.stringify(packet.messages).includes('FixtureNoteText'));
});

test('A malformed shopping receipt cannot enter the provider or diagnostics',async t=>{
  const secret='ForbiddenFixtureProperty';
  const {events}=await chat(t,{...cases.find(sample=>sample.read==='browse_shopping'),reject:true,secret,
    result:{status:'ok',total:1,rows:[{...offer,role:secret}]}});
  assert.deepEqual(events,[['browse_shopping',{}]]);
});

test('Shopping and takeout receipts are both visible in one provider call',async t=>{
  const shopping=cases.find(sample=>sample.read==='read_shopping_orders'&&!sample.write);
  const extra=cases.find(sample=>sample.read==='read_takeout_orders');
  const markers=[...shopping.markers,...extra.markers];
  const {packet,events}=await chat(t,{...shopping,extra,markers,text:'查一下购物和外卖的订单状态。',reply:'杯子发货了，面条还在路上。'});
  assert.deepEqual(events.at(-1),'model');
  assert.deepEqual(events.slice(0,-1).sort(),[[shopping.read,{}],[extra.read,{}]].sort());
  const messages=JSON.stringify(packet.messages);
  for(const marker of markers)assert.ok(messages.includes(marker));
});

test('A reading hint containing an unapproved private field cannot trigger a snapshot',async t=>{
  const sample=cases.find(sample=>sample.read==='read_shared_reading_position');
  const app={readingPosition:JSON.stringify({title:'Synthetic shelf',excerpt:'RejectedPrivateReadingExcerpt'})};
  const {packet,events}=await chat(t,{...sample,app,reply:'暂时看不到进度。'});
  assert.deepEqual(events,['model']);
  assert.doesNotMatch(JSON.stringify(packet.messages),/RejectedPrivateReadingExcerpt|FixtureChapterSeven/);
});

test('An unrelated conversation never preloads a catalog, balance or order history',async t=>{
  const {events,packet,diagnostics}=await chat(t,{scope:'shopping.order',text:'晚上好呀',personal:{catalog},reply:'晚上好。',markers:[]});
  assert.deepEqual(events,['model']);
  assert.equal(diagnostics.snapshotReads,undefined);
  assert.doesNotMatch(packet.messages.map(m=>m.content).join(' '),/BuiltInSyntheticMug|991927|Current app data|"mug":6900/);
});

test('A partial catalog retains the tool for genuinely missing data',async t=>{
  const sample=cases.find(c=>c.read==='browse_shopping');
  const {events,packet}=await chat(t,{...sample,legacy:true,result:{...sample.result,total:4,nextOffset:2}});
  assert.deepEqual(events,[[sample.read,{}],'model',[sample.write,sample.args]]);
  assert.ok(packet.tools.some(t=>t.function.name===sample.read));
});

test('Private chat follows catalog cursors locally and uses the best offer from page two',async t=>{
  const sample=cases.find(c=>c.read==='browse_shopping');
  const page=({offset})=>offset?{status:'ok',total:2,rows:[offer]}:{status:'ok',total:2,rows:[other],nextOffset:1};
  const {packets,events,diagnostics,reply}=await chat(t,{...sample,page,simulate(packet){
    const snapshot=packet.messages.find(m=>m.content.startsWith('Current app data'));
    const rows=JSON.parse(snapshot.content.split('\n')[1]).reads.flatMap(row=>row.value.rows);
    return toolResponse(sample.write,{...sample.choose(rows),replyAfterSuccess:sample.reply});
  }});
  assert.equal(packets.length,1);
  assert.deepEqual(events,[[sample.read,{}],[sample.read,{offset:1}],'model',[sample.write,sample.args]]);
  assert.equal(diagnostics.calls,1);
  assert.deepEqual(reply.bubbles,[sample.reply]);
  assert.ok(!packets[0].tools.some(t=>t.function.name===sample.read));
});

test('Read-ahead never dispatches a mutation, even if an invalid plan lists one',async()=>{
  const {readAppSnapshot}=await import('../dist/core/app-snapshot.js');
  const read={name:'place_shopping_order',arguments:{product:'mug'}};
  const turn={beforeRound:()=>[read.name],resolve:()=>assert.fail('An order was executed before a decision')};
  const tools=[{name:read.name,validateArguments:()=>true}];
  const result=await readAppSnapshot([read],tools,turn,{names:[]},{canReadAhead:()=>true,batch:()=>{}},new AbortController().signal);
  assert.deepEqual(result,[]);
});

for(const action of [
  {write:'give_user_simulated_money',text:'帮我转账五块钱',scope:'wallet.gift',personal:{catalog:{tools:['give_user_simulated_money'],prices:{},characterBalanceCents:6000}},
    args:{cents:500},receipt:{status:'ok',cents:500},reply:'五块给你啦。'},
  {write:'change_chat_theme',text:'聊天背景换成紫色',scope:'theme.change',args:{theme:'lilac'},receipt:{status:'ok'},reply:'换好了。'},
  {write:'couple_question',text:'在情侣空间留一个问题',scope:'garden.read',personal:{coupleSpace:true,question:true},
    args:{question:'明天想去哪里？'},receipt:{status:'ok'},reply:'我留了一个问题。'},
  {write:'keep_message',text:'帮我收藏这条消息',scope:'garden.read',personal:{keep:true},args:{},receipt:{status:'ok'},reply:'收好啦。'},
  {write:'publish_character_moment',text:'你发一条朋友圈分享晚霞',scope:'moments.publish',args:{text:'晚霞好美。'},receipt:{status:'ok'},reply:'发好啦。'},
  {write:'create_calendar_event',text:'新建日历 2030-04-30 看晚霞',scope:'calendar.read',personal:{calendar:true},
    args:{title:'看晚霞',date:'2030-04-30',time:'18:15',utcOffsetMinutes:480},receipt:{status:'ok',eventId:randomUUID()},reply:'约好啦。'},
  {write:'leave_reading_bubble',text:'在共读留一条阅读气泡',scope:'book.annotate',app:{readingPosition:JSON.stringify({title:'Synthetic shelf'})},
    args:{text:'看到这里啦。'},receipt:{status:'ok'},reply:'我留了个气泡。'},
  {write:'invite_star_trail',text:'邀请我玩摘星径吧',scope:'game.play',personal:{game:true},args:{strategy:'careful'},
    card:true,receipt:{status:'ready'},reply:'来和我摘星星吗？'},
  {write:'manage_shared_music',text:'共听换下一首歌',scope:'music.control',args:{action:'next'},
    receipt:{status:'ok',title:'FixtureTrack',playing:true},reply:'换好啦。'},
  {write:'use_x_forum',text:'在论坛发帖分享晚霞',scope:'forum.use',args:{action:'publish',text:'今天的晚霞真美。'},
    receipt:{status:'ok',id:'forum-post-id'},reply:'发好了。'},
  {write:'create_signed_note',text:'帮我新建笔记，明天看晚霞。',scope:'notes.read',args:{title:'晚霞',text:'明天看晚霞。'},
    receipt:{status:'ok',noteId:randomUUID(),updatedAt:200},reply:'记好了。'},
  {write:'manage_shared_garden',text:'给花园的植物修剪一下',scope:'garden.read',personal:{coupleSpace:true,garden:['prune']},
    args:{task:'prune'},receipt:{status:'ok',task:'prune'},reply:'修剪好了。'}
])test('A single authorized '+action.write+' uses one request and one execution',async t=>{
  const {packet,events}=await chat(t,{...action,markers:[]});
  assert.deepEqual(events,['model',[action.write,action.args]]);
  const schema=packet.tools.find(tool=>tool.function.name===action.write).function.parameters;
  assert.ok(JSON.stringify(schema).includes(action.card?'replyWithCard':'replyAfterSuccess'));
});

for(const protocol of ['gemini-native','anthropic-native'])test(protocol+' compares and sends an immediate gift in one request',async t=>{
  const sample=cases.find(c=>c.read==='browse_shopping');
  const {events}=await chat(t,{...sample,protocol});
  assert.deepEqual(events,[[sample.read,{}],'model',[sample.write,sample.args]]);
});

test('A short purchase follow-up uses this turn’s fresh picks from the previous app',async t=>{
  const sample=cases.find(c=>c.read==='browse_shopping');
  const {events}=await chat(t,{...sample,text:'那就买便宜的那款吧',history:[{role:'user',text:'看看商城有什么杯子？'}]});
  assert.deepEqual(events,[[sample.read,{}],'model',[sample.write,sample.args]]);
});

test('A reference to an existing gift does not browse new products',async t=>{
  const sample=cases.find(c=>c.write==='expedite_shopping_gift');
  const {events}=await chat(t,{...sample,text:'把刚才那份礼物立即送达'});
  assert.deepEqual(events,[[sample.read,{}],'model',[sample.write,sample.args]]);
});

test('An ordinary chat about eating never reads private health records',async t=>{
  const sample=cases.find(c=>c.read==='read_daily_checkins');
  const {events}=await chat(t,{...sample,text:'我吃了碗面，今天过得不错。',reply:'听着好香。'});
  assert.deepEqual(events,['model']);
});

test('An earlier refusal about an app prevents automatic disclosure',async t=>{
  const sample=cases.find(c=>c.name==='shopping status');
  const {events}=await chat(t,{...sample,history:[{role:'user',text:'以后别查我的购物订单。'}],text:'刚才那个购物订单呢？',reply:'需要我查一下吗？'});
  assert.deepEqual(events,['model']);
});

test('A call invitation can accompany a reply without an unrelated app connection',async t=>{
  const {packet,events,reply}=await chat(t,{noBridge:true,scope:'garden.read',personal:{voiceCall:true},text:'给我打个电话吧。',
    write:'start_voice_call',args:{},card:true,reply:'接一下吗？',markers:[]});
  assert.equal(reply.voiceCall,true);
  assert.deepEqual(events,['model']);
  assert.ok(packet.tools.some(t=>t.function.name==='start_voice_call'&&t.function.parameters.properties.replyWithCard));
});

test('A music queue read cannot carry a simulated change receipt',async()=>{
  const {withAppReply}=await import('../dist/core/app-replies.js');
  const inputSchema={type:'object',properties:{action:{enum:['list','next']}}};
  const definition=withAppReply({name:'manage_shared_music',inputSchema,validateArguments:()=>true},true);
  assert.equal(definition.validateArguments({action:'list',replyAfterSuccess:'Changed it.'}),false);
  assert.equal(definition.validateArguments({action:'next',replyAfterSuccess:'Changed it.'}),true);
  assert.deepEqual(Object.keys(inputSchema.properties),['action']);
});

for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
  for(const daily of ['diary','schedule'])test(protocol+' writes inline '+daily+' in one verified private turn',async t=>{
    const day='2026-12-23';
    const text=daily==='diary'?'I walked in the garden.':['00','05','08','11','14','17','20','23'].map(hour=>hour+':00 Walk').join('\n');
    const write='generate_character_'+daily,args={day,text};
    const {events,packet}=await chat(t,{protocol,daily,write,args,scope:'character.schedule.read',
      personal:{inlineGeneration:true,dailyZone:'UTC'},text:daily==='diary'?'写一篇日记。':'帮我生成日程。',
      receipt:{status:'saved',day},reply:'记下了。',sensitive:[text]});
    assert.deepEqual(events,['model',[write,args]]);
    assert.match(JSON.stringify(packet.tools),/replyAfterSuccess/);
  });
  test(protocol+' refreshes the fictional forum with the post from a single private response',async t=>{
    const post={name:'Lane',handle:'lane',text:'A bright morning.'};
    const write='use_x_forum',args={action:'refresh',post};
    const {events,packet}=await chat(t,{protocol,write,args,scope:'forum.use',personal:{inlineGeneration:true},
      text:'请刷新论坛。',receipt:{status:'ok',posts:[{id:'new',authorId:'actor',text:post.text}]},
      reply:'刷新好了。',sensitive:[post.text]});
    assert.deepEqual(events,['model',[write,args]]);
    assert.match(JSON.stringify(packet.tools),/replyAfterSuccess/);
  });
}

const workflowName='run_private_workflow';
for(const workflow of [false,true])for(const mode of ['separate reply','missing','unverified','internal text']){
  test('a gift needs real character speech · '+(workflow?'workflow':'direct')+' · '+mode,async t=>{
    const goods=cases.find(c=>c.read==='browse_shopping');
    const speech='把这只杯子留给你，明早一起喝茶。';
    const plan=giftWorkflow(3500);
    plan.steps.shift();
    delete plan.steps[0].select.exclude;
    delete plan.replyAfterSuccess;
    const name=workflow?workflowName:goods.write;
    const content=mode==='internal text'?'<think>private notes</think>':mode==='missing'?'':JSON.stringify({reply:speech});
    const {reply,events,diagnostics,packets}=await chat(t,{...goods,legacyLoop:true,chat:giftThread(),
      text:workflow?'选个小礼物。':goods.text,receipt:mode==='unverified'?{status:'unavailable'}:goods.receipt,
      simulate:()=>{
        const wire=mock('openai-compatible',true,true,false,{name,id:'gift',args:workflow?plan:goods.args});
        return new Response(wire.replace('"delta":{','"delta":{"content":'+JSON.stringify(content)+','),
          {headers:{'content-type':'text/event-stream'}});
      }});
    assert.equal(packets.length,1);
    if(mode==='missing'||mode==='internal text'){
      assert.equal(diagnostics.code,'gift_reply_missing');
      assert.equal(reply,undefined);
      assert.equal(events.filter(e=>e[0]===goods.write).length,0);
    }else{
      assert.equal(diagnostics.code,undefined);
      assert.equal(events.filter(e=>e[0]===goods.write).length,1);
      if(mode==='unverified')assert.ok(!JSON.stringify(reply).includes(speech));
      else assert.deepEqual(reply.bubbles,[speech]);
    }
    if(!workflow)assert.ok(packets[0].tools.find(t=>t.function.name===name).function.parameters.required.includes('replyAfterSuccess'));
  });
}

function giftWorkflow(maxCents){
  return {
    steps:[
      {id:'orders',name:'read_shopping_orders',arguments:{}},
      {id:'goods',name:'browse_shopping',arguments:{},select:{
        by:'cents',order:'min',exclude:{from:'orders',field:'title'}
      }},
      {id:'gift',name:'send_shopping_gift',arguments:{deliverNow:true},
        when:[{from:'goods',path:'selected.cents',op:'lte',value:maxCents}],
        bind:[{from:'goods',path:'selected.ref',parameter:'ref'}]}
    ],
    replyAfterSuccess:'给你挑了件小惊喜，已经送到了。',replyIfUnavailable:'这次还没有挑到合适的。'
  };
}
for(const [mode,title,selected] of [
  ['quantity',offer.title+' × 1',other],
  ['multiple lines',parcel.title+' × 2、'+offer.title+' × 1',other],
  ['all purchased',offer.title+' × 1、'+other.title+' × 1',undefined],
  ['clipped',('A'.repeat(49)+' × 1、'+offer.title+' × 1').slice(0,54),undefined],
  ['punctuation in title','陶瓷、'+offer.title+' × 1',offer]
])test('private workflow skips previous shopping orders · '+mode,async t=>{
  const shopping=cases.find(c=>c.read==='read_shopping_orders'&&!c.write);
  const goods=cases.find(c=>c.read==='browse_shopping');
  const plan=giftWorkflow(3500);
  const {events,packets,diagnostics,reply}=await chat(t,{...shopping,extra:goods,legacyLoop:true,
    text:'查一下购物订单，再帮我挑一件没送过的商品。',result:{status:'ok',total:1,rows:[{...parcel,title}]},
    receipt:{...goods.receipt,title:(selected??offer).title,cents:(selected??offer).cents},
    simulate:()=>toolResponse(workflowName,plan)});
  assert.deepEqual(events.filter(e=>e[0]===goods.write),selected?[[goods.write,{ref:selected.ref,deliverNow:true}]]:[]);
  assert.equal(diagnostics.code,undefined);
  assert.equal(packets.length,1);
  assert.ok(JSON.stringify(packets[0]).includes(title));
  assert.deepEqual(reply.bubbles,[selected?plan.replyAfterSuccess:plan.replyIfUnavailable]);
});
for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
  for(const mode of ['initiative','cached','decline','duplicate','no budget','partial','bad reference']){
    test(protocol+' private workflow '+mode+' uses one decision and verifies every effect',async t=>{
      const shopping=cases.find(c=>c.read==='read_shopping_orders'&&!c.write);
      const goods=cases.find(c=>c.read==='browse_shopping');
      const plan=giftWorkflow(mode==='no budget'?1:3500);
      if(mode==='bad reference')plan.steps[2].bind[0].from='missing';
      const earlier={...parcel,title:mode==='duplicate'?offer.title:parcel.title};
      const result={status:'ok',total:1,rows:[earlier]};
      const selected=mode==='duplicate'?other:offer;
      const extra=mode==='partial'?{...goods,result:{...goods.result,total:3,nextOffset:2}}:goods;
      const {packets,events,diagnostics,reply}=await chat(t,{...shopping,protocol,result,extra,
        legacyLoop:true,text:mode==='cached'?'查一下购物订单，再帮我挑一件商品。':
          mode==='decline'?'不要给我买东西，也不要花钱。':'今天终于忙完了，想听你说点开心的。',
        receipt:{...goods.receipt,title:selected.title,cents:selected.cents},
        simulate(){return new Response(mock(protocol,true,true,false,{name:workflowName,id:'plan',args:plan}),
          {headers:{'content-type':'text/event-stream'}});}
      });
      assert.equal(packets.length,1);
      assert.equal(diagnostics.calls,1);
      assert.equal(diagnostics.agentBudget.modelCalls,1);
      const writes=events.filter(e=>e[0]===goods.write);
      if(mode==='bad reference'||mode==='decline'){
        assert.ok(diagnostics.code);
        assert.equal(writes.length,0);
        assert.deepEqual(events,['model']);
        return;
      }
      assert.ok(JSON.stringify(packets).includes(workflowName),'Authorized decisions must allow a dependent lookup');
      assert.equal(diagnostics.code,undefined,JSON.stringify(diagnostics));
      assert.equal(events.filter(e=>e[0]===shopping.read).length,1);
      assert.equal(events.filter(e=>e[0]===goods.read).length,1);
      assert.equal(events.indexOf('model'),mode==='cached'?2:0);
      const skip=mode==='no budget'||mode==='partial';
      assert.deepEqual(writes,skip?[]:[[goods.write,{ref:selected.ref,deliverNow:true}]]);
      assert.deepEqual(reply.bubbles,[skip?plan.replyIfUnavailable:plan.replyAfterSuccess]);
      assert.equal(diagnostics.agentBudget.toolCalls,skip?2:3);
      assert.equal(diagnostics.workflow?.outcome,skip?'unavailable':'success');
      assert.equal(diagnostics.workflow?.planned,3);
      assert.equal(diagnostics.workflow?.cachedReads,mode==='cached'?2:0);
      assert.ok(!JSON.stringify(diagnostics).includes(offer.ref));
    });
  }
}

for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
  test(protocol+' empty catalog never displays a prewritten success claim',async t=>{
    const goods=cases.find(c=>c.read==='browse_shopping');
    const plan={steps:[{id:'q',name:goods.read,arguments:{query:'book light'}}],
      replyAfterSuccess:'I found two options for you.'};
    const {packets,events,diagnostics,reply}=await chat(t,{...goods,legacyLoop:true,protocol,
      text:'最近晚上看书有点暗，想先看看有什么选择。',result:{status:'ok',total:0,rows:[]},
      simulate:()=>new Response(mock(protocol,true,true,false,{name:workflowName,id:'lookup',args:plan}),
        {headers:{'content-type':'text/event-stream'}})});
    assert.equal(packets.length,1);
    assert.equal(diagnostics.code,undefined);
    assert.deepEqual(events,['model',[goods.read,{query:'book light'}]]);
    assert.match(reply.bubbles.join(' '),/没有可展示的记录/);
    assert.doesNotMatch(reply.bubbles.join(' '),/I found two options/);
  });
}
for(const mode of ['success','invalid second','missing receipt','read only','follow pages']){
  test('role-chosen workflow across apps '+mode,async t=>{
    const goods=cases.find(c=>c.read==='browse_shopping');
    const plan=giftWorkflow(3500);
    plan.steps.shift();
    delete plan.steps[0].select.exclude;
    if(mode==='follow pages')plan.steps[0].select.scope='catalog';
    if(mode==='read only'){
      plan.steps.pop();
      delete plan.steps[0].select;
      plan.replyAfterSuccess='你看看这两款。';
    }else plan.steps.push({id:'react',name:'react_to_message',arguments:{reaction:mode==='invalid second'?'😮':'✨'}});
    plan.replyIfFailed='没有确认送达。';
    const {packets,events,diagnostics,reply}=await chat(t,{...goods,legacyLoop:true,app:{reactions:'✨',splitBubbles:'enabled'},
      text:'今天总算忙完啦！',receipt:mode==='missing receipt'?{status:'unavailable'}:goods.receipt,
      page:mode==='follow pages'?args=>args.offset===1?{status:'ok',total:2,rows:[offer]}:
        {status:'ok',total:2,rows:[other],nextOffset:1}:undefined,
      simulate:()=>toolResponse(workflowName,plan)});
    assert.equal(packets.length,1);
    assert.equal(diagnostics.calls,1);
    if(mode==='invalid second'){
      assert.deepEqual(events,['model']);
      assert.equal(diagnostics.code,'invalid_tool_arguments');
      return;
    }
    assert.equal(diagnostics.code,undefined,JSON.stringify(diagnostics));
    const reads=[[goods.read,{}]];
    if(mode==='follow pages')reads.push([goods.read,{offset:1}]);
    if(mode==='read only'){
      assert.deepEqual(events,['model',...reads]);
      assert.match(reply.bubbles.join(' '),/CobaltFixtureMug/);
      assert.match(reply.bubbles.join(' '),/AmberFixtureMug/);
      assert.ok(!JSON.stringify(reply).includes(offer.ref));
      return;
    }
    assert.deepEqual(events,['model',...reads,[goods.write,goods.args]]);
    const failed=mode==='missing receipt';
    assert.equal(reply.reaction,failed?'':'✨');
    assert.deepEqual(reply.bubbles,[failed?plan.replyIfFailed:plan.replyAfterSuccess]);
  });
}

for(const diary of [true,false])test('Account enhanced reply reads '+(diary?'a saved diary':'recorded activity'),async t=>{
  const account=memoryFixture(t,{account:true}).repo;
  const name=diary?'read_character_diary':'get_user_status';
  const args=diary?{day:'2030-04-30'}:{category:'activity',mode:'latest'};
  const result=diary?{day:args.day,excerpt:'Synthetic hiking day'}:
    {category:'activity',status:'recorded',records:[{data:{steps:3210}}]};
  const sense=diary?undefined:{bind:()=>({role:'a',verify(){},async read(query){assert.deepEqual(query,args);return result;}})};
  const {packets,diagnostics,reply}=await chat(t,{account,adaptive:true,sense,chat:accountThread(),
    scope:'character.schedule.read',text:'How are things going?',legacyLoop:true,read:name,result,
    simulate:(_,n)=>new Response(mock('openai-compatible',true,n===1,false,n===1?
      {id:'check',name,args}:{text:JSON.stringify({reply:'All checked.'})}),{headers:{'content-type':'text/event-stream'}})});
  assert.equal(packets.length,2,JSON.stringify(diagnostics));
  assert.ok(packets[0].tools.some(tool=>tool.function.name===name));
  assert.ok(!packets[1].tools?.length);
  assert.match(JSON.stringify(packets[1].messages),diary?/Synthetic hiking day/:/3210/);
  assert.deepEqual(reply.bubbles,['All checked.']);
});

for(const adaptive of [true,false])test('Direct diary and status reads require opt-in and grants · '+adaptive,async t=>{
  const account=memoryFixture(t,{account:true}).repo;
  const {packets}=await chat(t,{account,adaptive,chat:accountThread(),scope:adaptive?'calendar.read':'character.schedule.read',
    sense:adaptive?undefined:{bind:()=>({role:'a',verify(){},read(){assert.fail('unexpected sensor read');}})},
    text:'How are things going?',simulate:()=>new Response(mock('openai-compatible',true,false,false,
      {text:JSON.stringify({reply:'Hello.'})}),{headers:{'content-type':'text/event-stream'}})});
  assert.equal(packets.length,1);
  assert.ok(!packets[0].tools?.some(tool=>['get_user_status','read_character_diary'].includes(tool.function.name)));
});

function accountThread(...lines){
  return {chatSourceCurrent:()=>true,chatContext(_source,_turn,text){
    const ref=(id,preview)=>({id,revision:1,author:'user',preview,withdrawable:false});
    return {history:lines.map((line,i)=>({role:'user',text:line,ref:ref('prev-'+i,line)})),
      current:ref('msg',text),quotes:[]};
  }};
}

for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
  test(protocol+' authorized lookup without a topic hint uses only its local receipt',async t=>{
    const garden=cases.find(c=>c.read==='get_garden_status');
    const plan={steps:[{id:'health',name:garden.read,arguments:{}}],replyAfterSuccess:'Fabricated health 42'};
    const {events,packets,diagnostics,reply}=await chat(t,{...garden,protocol,legacyLoop:true,
      personal:{mcp:undefined},chat:accountThread('那株绿萝现在归你照料。'),text:'它近况如何呀？',
      simulate:()=>new Response(mock(protocol,true,true,false,{name:workflowName,id:'lookup',args:plan}),
        {headers:{'content-type':'text/event-stream'}})});
    assert.equal(packets.length,1);
    assert.match(JSON.stringify(packets[0].tools??[]),/get_garden_status/);
    assert.deepEqual(events,['model',[garden.read,{}]]);
    assert.equal(diagnostics.calls,1);
    assert.equal(diagnostics.agentBudget.modelCalls,1);
    assert.equal(diagnostics.agentBudget.toolCalls,1);
    assert.match(reply.bubbles.join(' '),/97/);
    assert.doesNotMatch(reply.bubbles.join(' '),/Fabricated/);
  });

  test(protocol+' verified lookup history never revives the purchase path',async t=>{
    const order=cases.find(c=>c.read==='read_shopping_orders'&&!c.write);
    const {events,packet}=await chat(t,{...order,protocol,personal:{catalog},
      chat:accountThread('查一下我的购物订单到哪了？'),text:'再查一下呢？'});
    assert.deepEqual(events,[[order.read,{}],'model']);
    assert.doesNotMatch(JSON.stringify(packet.tools),/place_shopping_order|send_shopping_gift|expedite_shopping_gift/);
  });

  test(protocol+' saved refusal controls the read directory and prefetch even with an empty submitted history',async t=>{
    const garden=cases.find(c=>c.read==='get_garden_status');
    const {events,packet}=await chat(t,{...garden,protocol,chat:accountThread('不要查花园。')});
    assert.deepEqual(events,['model']);
    assert.doesNotMatch(JSON.stringify(packet.tools??[]),/get_garden_status|get_garden_tasks/);
  });

  test(protocol+' pure workflow output cannot predict a record before lookup',async t=>{
    const garden=cases.find(c=>c.read==='get_garden_status');
    const plan={steps:[{id:'health',name:garden.read,arguments:{}}],replyAfterSuccess:'Fabricated health 42'};
    const {events,packets,reply}=await chat(t,{...garden,protocol,legacyLoop:true,text:'Hi!',
      simulate:()=>new Response(mock(protocol,true,true,false,{name:workflowName,id:'lookup',args:plan}),
        {headers:{'content-type':'text/event-stream'}})});
    assert.equal(packets.length,1);
    assert.deepEqual(events,['model',[garden.read,{}]]);
    assert.match(reply.bubbles.join(' '),/97/);
    assert.doesNotMatch(reply.bubbles.join(' '),/Fabricated/);
  });
}

test('A withdrawal breaks target continuity even when the client supplies an older request',async t=>{
  const order=cases.find(c=>c.read==='read_shopping_orders'&&!c.write);
  const previous=accountThread(order.text);
  const chatSource={...previous,chatContext(...args){
    const value=previous.chatContext(...args);
    value.history.push({role:'user',text:'',withdrawn:true});
    return value;
  }};
  const {events}=await chat(t,{...order,chat:chatSource,history:[{role:'user',text:order.text}],text:'再查一下呢？'});
  assert.deepEqual(events,['model']);
});

for(const name of ['manage_shared_music','use_x_forum']){
  test('Read-only continuation retains validated '+name+' projection',async t=>{
    const previous=cases.find(c=>c.read===name);
    const {events,packet,diagnostics}=await chat(t,{...previous,chat:accountThread(previous.text),text:'再查一下呢？'});
    assert.deepEqual(events,[[name,previous.readArgs],'model']);
    assert.equal(diagnostics.calls,1);
    assert.ok(!JSON.stringify(packet.tools??[]).includes(name));
  });
}

for(const text of ['麻烦重新核查一下。','请再帮我看一眼。']){
  test('A new formulation can refresh a single granted lookup · '+text,async t=>{
    const garden=cases.find(c=>c.read==='get_garden_status');
    const {events,diagnostics}=await chat(t,{...garden,chat:accountThread(garden.text),text});
    assert.deepEqual(events,[[garden.read,{}],'model']);
    assert.equal(diagnostics.agentBudget.toolCalls,1);
  });
}

test('Ambiguous repeats, topic switches and greetings do not pick a target or replay a charge',async t=>{
  const order=cases.find(c=>c.read==='read_shopping_orders'&&!c.write);
  const garden=cases.find(c=>c.read==='get_garden_status');
  for(const [text,prior] of [['再查一下呢？','看看花园状态和购物订单。'],['早安。',order.text],['请查一下出租车费用。',order.text]]){
    const {events,packet}=await chat(t,{...order,extra:garden,chat:accountThread(prior),text,reply:'What would you like to check?'});
    assert.deepEqual(events,['model']);
    assert.match(JSON.stringify(packet.tools),/get_garden_status/);
  }
});

test('A direct order status query cannot submit a second purchase through the workflow',async t=>{
  const order=cases.find(c=>c.read==='read_shopping_orders'&&!c.write);
  const {events,packet}=await chat(t,{...order,text:'我的购物订单到哪了？',personal:{catalog}});
  assert.deepEqual(events,[[order.read,{}],'model']);
  assert.doesNotMatch(JSON.stringify(packet.tools),/place_shopping_order|send_shopping_gift/);
});

for(const mcp of [true,false]){
  test('Stored refusal covers both preparation and granted lookup tools, mcp='+mcp,async t=>{
    const garden=cases.find(c=>c.read==='get_garden_status');
    for(const text of ['那花园现在怎么样？','它现在怎样了？']){
      const {events,packet}=await chat(t,{...garden,personal:{mcp:mcp||undefined,appSnapshot:mcp||undefined},chat:accountThread('我不允许你查看我的花园。'),text});
      assert.deepEqual(events,['model']);
      assert.doesNotMatch(JSON.stringify(packet.tools??[]),/get_garden_status|get_garden_tasks/);
    }
  });
}

test('Mentioning a place does not automatically share the current garden state',async t=>{
  const garden=cases.find(c=>c.read==='get_garden_status');
  const {events,packet}=await chat(t,{...garden,text:'回家的路上遇到一座很美的花园。'});
  assert.deepEqual(events,['model']);
  assert.match(JSON.stringify(packet.tools),/get_garden_status/);
});

test('A statement about showing something is not a request to retrieve an order',async t=>{
  const order=cases.find(c=>c.name==='shopping status');
  const {events,packet}=await chat(t,{...order,chat:accountThread('Check my shopping orders.'),text:'I can show you.'});
  assert.deepEqual(events,['model']);
  assert.match(JSON.stringify(packet.tools),/read_shopping_orders/);
});

test('A declined call does not revoke a separate garden lookup',async t=>{
  const garden=cases.find(c=>c.read==='get_garden_status');
  const {events,packet}=await chat(t,{...garden,chat:accountThread('不用给我打电话，帮我看看花园。'),text:'花园现在怎么样？'});
  assert.deepEqual(events,[[garden.read,{}],'model']);
  assert.match(JSON.stringify(packet.tools),/get_garden_status/);
});

for(const text of ['帮我处理这个外卖代付？','能帮我处理这个外卖代付吗？']){
  test('Punctuation cannot remove a pending payment decision · '+text,async t=>{
    const sample=cases.find(c=>c.name==='pending takeout payment');
    const {events,packet}=await chat(t,{...sample,text});
    assert.deepEqual(events,[[sample.read,{}],'model',[sample.write,sample.args]]);
    assert.doesNotMatch(JSON.stringify(packet.tools),/place_takeout_order|send_takeout_gift/);
  });
}

for(const text of ['这笔外卖代付现在是什么状态？','我的外卖代付有进展吗？','外卖订单到哪了？','我刚刚说的是那笔外卖代付。','看一下外卖代付。']){
  test('A pending receipt does not authorize an order response · '+text,async t=>{
    const sample=cases.find(c=>c.name==='pending takeout payment');
    const {events,packets,diagnostics}=await chat(t,{...sample,text,
      simulate:()=>toolResponse(sample.write,{...sample.args,replyAfterSuccess:'Paid.'})});
    assert.equal(packets.length,1);
    assert.equal(diagnostics.calls,1);
    assert.deepEqual(events.filter(e=>e[0]===sample.write),[]);
    assert.doesNotMatch(JSON.stringify(packets[0].tools??[]),/respond_takeout_proxy|send_takeout_gift|place_takeout_order/);
  });
}

test('A payment response cannot substitute an unverified order for a current pending order',async t=>{
  const sample=cases.find(c=>c.name==='pending takeout payment');
  const {events,packets}=await chat(t,{...sample,
    simulate:()=>toolResponse(sample.write,{...sample.args,ref:randomUUID(),replyAfterSuccess:'Paid.'})});
  assert.equal(packets.length,1);
  assert.deepEqual(events,[[sample.read,{}],'model']);
});

for(const text of ['帮我解释一下外卖代付。','我刚说的“帮我处理这个外卖代付”是什么意思？','能帮我说说这笔外卖代付有进展吗？']){
  test('An explanation or quotation is not a payment mandate · '+text,async t=>{
    const sample=cases.find(c=>c.name==='pending takeout payment');
    const {events,packets}=await chat(t,{...sample,text,
      simulate:()=>toolResponse(sample.write,{...sample.args,replyAfterSuccess:'Paid.'})});
    assert.equal(packets.length,1);
    assert.deepEqual(events.filter(e=>e[0]===sample.write),[]);
    assert.doesNotMatch(JSON.stringify(packets[0].tools??[]),/respond_takeout_proxy/);
  });
}

test('Multiple pending orders require clarification before a payment decision',async t=>{
  const sample=cases.find(c=>c.name==='pending takeout payment');
  const [row]=sample.result.rows;
  const result={status:'ok',total:2,rows:[row,{...row,ref:randomUUID()}]};
  const {events,packets}=await chat(t,{...sample,result,
    simulate:()=>toolResponse(sample.write,{...sample.args,replyAfterSuccess:'Paid.'})});
  assert.equal(packets.length,1);
  assert.deepEqual(events,[[sample.read,{}],'model']);
  assert.doesNotMatch(JSON.stringify(packets[0].tools??[]),/respond_takeout_proxy/);
});

for(const text of ['替我决定这笔代付。','帮我确认一下那笔外卖代付。']){
  test('A delegated decision can use the unique incoming payment · '+text,async t=>{
    const sample=cases.find(c=>c.name==='pending takeout payment');
    const {events,diagnostics}=await chat(t,{...sample,text});
    assert.equal(diagnostics.calls,1);
    assert.deepEqual(events,[[sample.read,{}],'model',[sample.write,sample.args]]);
  });
}

for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
  for(const readOnly of [false,true])test(protocol+' library discovery without prefetch, read-only='+readOnly,async t=>{
    const {packet,events}=await chat(t,{
      scope:'notes.read',additionalGrant:'book.annotate',protocol,personal:{savedNotes:true},
      app:{readingPosition:JSON.stringify({title:'Synthetic shelf'})},markers:[],
      text:readOnly?'Read-only, please.':'笔记末尾补充一行。',reply:'Which passage did you mean?'
    });
    assert.deepEqual(events,['model']);
    const tools=JSON.stringify(packet.tools);
    for(const name of ['read_notes','read_shared_reading_position','search_signed_notes'])assert.ok(tools.includes(name),name);
    for(const name of ['leave_reading_bubble','append_shared_note','edit_signed_note','set_signed_note_star']){
      assert.equal(tools.includes(name),!readOnly,name);
    }
    if(readOnly)assert.ok(!tools.includes('create_signed_note'));
  });
}

for(const mcp of [true,undefined])test('A question alone cannot prefetch a shared note, mcp='+!!mcp,async t=>{
  const {packet,events}=await chat(t,{...cases.find(sample=>sample.read==='read_notes'),
    personal:{savedNotes:true,mcp},text:'我的笔记本电脑呢？',reply:'When did you last see it?'});
  assert.deepEqual(events,['model']);
  assert.ok(!JSON.stringify(packet).includes('FixtureNoteText'));
});

for(const workflow of [false,true])test('Read-only library rejects a proposed write, workflow='+workflow,async t=>{
  const name='leave_reading_bubble',args={text:'Synthetic annotation'};
  const {packets,events,diagnostics}=await chat(t,{
    scope:'notes.read',additionalGrant:'book.annotate',personal:{savedNotes:true},
    app:{readingPosition:JSON.stringify({title:'Synthetic shelf'})},
    text:'只想看看。',receipt:{status:'ok',title:'Synthetic shelf'},
    simulate:()=>workflow?toolResponse('run_private_workflow',{steps:[{id:'bubble',name,arguments:args}]}):
      toolResponse(name,{...args,replyAfterSuccess:'Done.'})
  });
  assert.equal(packets.length,1);
  assert.deepEqual(events,['model']);
  assert.ok(diagnostics.code);
});

for(const text of ['帮我找一下笔记本电脑。','Read the keynote.','把笔记本电脑的名称改成晨星。']){
  test('An embedded topic cannot prefetch note content: '+text,async t=>{
    const {packet,events}=await chat(t,{...cases.find(sample=>sample.read==='read_notes'),
      extra:{read:'search_signed_notes',result:signedPage},text,reply:'Could you clarify?'});
    assert.deepEqual(events,['model']);
    assert.ok(JSON.stringify(packet.tools).includes('read_notes'));
    assert.doesNotMatch(JSON.stringify(packet),/FixtureNoteText|AmberFixtureNote/);
  });
}

const dreamLook={scope:'garden.read',read:'get_garden_status',markers:['pinkrose','saved_state'],
  personal:{coupleSpace:true},result:{status:'ok',data:{species:'pinkrose',health:100,care:1,careGoal:7,source:'saved_state'}},
  reply:'That little rose has its first sprout. Come see it with me.'};
for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
  test(protocol+' dream garden look uses one verified snapshot before the character speaks',async t=>{
    const {events,packet,diagnostics}=await chat(t,{...dreamLook,protocol,
      chat:accountThread('We can visit our garden now!'),text:'Go take a look 😁'});
    assert.deepEqual(events,[[dreamLook.read,{}],'model']);
    assert.equal(diagnostics.agentBudget.modelCalls,1);
    assert.equal(diagnostics.agentBudget.toolCalls,1);
    const body=JSON.stringify(packet);
    assert.match(body,/blush rose/);
    assert.match(body,/sprout/i);
    assert.doesNotMatch(JSON.stringify(packet.tools??[]),/get_garden_status|get_garden_tasks|read_garden_journal/);
  });
}
test('dream garden look recognizes a direct invitation or a combined message without extra reads',async t=>{
  for(const text of ['Go take a look at our garden!', 'We can visit our garden now!\nGo take a look 😁','去看看我们的花园吧','去逛逛梦境花园吧','Visit our garden!', '看看梦境花园吧']){
    const {events,packet}=await chat(t,{...dreamLook,text});
    assert.deepEqual(events,[[dreamLook.read,{}],'model'],text);
    assert.doesNotMatch(JSON.stringify(packet.tools??[]),/get_garden_status|get_garden_tasks|read_garden_journal/);
  }
});
test('dream garden look never guesses a target, crosses a refusal, or grants a write',async t=>{
  for(const [prior,text] of [['We can visit our garden and read our calendar.','Go take a look!'],
    ['I passed a public garden.','Go take a look!'],['Do not look at our garden.','Go take a look!'],
    ['We can visit our garden.','Go take a look at this picture!'],['We can visit our garden.','Goodnight.'],
    ['Hello.','Go take a look at a public garden.'],['Hello.','Our garden is lovely. Go take a look at this picture!'],
    ['We can visit our garden.','Do not look.']]){
    const {events}=await chat(t,{...dreamLook,chat:accountThread(prior),text,reply:'What did you mean?'});
    assert.deepEqual(events,['model'],prior+' / '+text);
  }
});
