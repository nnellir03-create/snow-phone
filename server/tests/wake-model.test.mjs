import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createB2} from '../dist/b2/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';
import {contact} from '../dist/core/account-jobs.js';
import {decideSense} from '../dist/core/sense-decision.js';
import {WakeService,wakeTurn} from '../dist/core/wake-service.js';
import {readWakeReply,wakeAnswer,wakeGuidance,wakeSchema} from '../dist/core/wake-model.js';
import {mock} from './sdk-provider.mjs';

const plan={action:'schedule',afterMinutes:15,note:'回想之前的对话'};
const rhythm={action:'mode',mode:'low',minutes:120,reason:'Focus on my work'};
const grants={plan:true,rhythm:true};
test('A silent proactive decision can adjust its own rhythm or set a future wake, never both',()=>{
  for(const command of [plan,rhythm]){
    const answer={decision:'skip'};
    assert.deepEqual(wakeAnswer({...answer,wakeControl:command},grants),{answer,command});
    assert.deepEqual(wakeAnswer({decision:'send',text:'Hi',wakeControl:command},grants),
      {answer:{decision:'send',text:'Hi'},command});
    assert.throws(()=>wakeAnswer({...answer,wakeControl:[plan,rhythm]},grants));
    assert.throws(()=>wakeAnswer({...answer,wakeControl:command,action:{}},grants));
    assert.throws(()=>wakeAnswer({...answer,wakeControl:{...command,role:'another'}},grants));
  }
});
test('Only granted wake options are offered and accepted. Instructions stay in English.',()=>{
  for(const allowed of [{plan:true,rhythm:false},{plan:false,rhythm:true},{plan:false,rhythm:false}]){
    for(const chat of [true,false]){
      const prompt=wakeGuidance(allowed,chat);
      assert.doesNotMatch(prompt,/\p{Script=Han}/u);
      assert.equal(prompt.includes('afterMinutes'),allowed.plan);
      assert.equal(prompt.includes('natural waking'),allowed.rhythm);
    }
    for(const [command,ok] of [[plan,allowed.plan],[rhythm,allowed.rhythm]]){
      assert.equal(wakeSchema(allowed)?.safeParse(command).success??false,ok);
      if(!ok)assert.throws(()=>wakeAnswer({decision:'skip',wakeControl:command},allowed));
    }
  }
  assert.equal(wakeSchema(),undefined);
});

async function fixture(t,protocol='openai-compatible',text='See you later.'){
  const repo=new ProfileRepository(':memory:'),models=new ConfigRepository(':memory:');
  const role='fixture-role';
  let turnId=randomUUID(),id='current';
  repo.db.exec("INSERT INTO imports(digest,summary,conversation_summary,apps_summary) VALUES('fixture','{}','{}','{}')");
  repo.save('char',role,0,{name:'Synthetic',permissions:{0:true,14:true}},randomUUID(),randomUUID());
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:0,value:{toggle0:true,interval:60}});
  repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id,
    profile:{role,author:'user',text,turnId,createdAt:Date.now()}}]});
  const base='https://fixture.example/v1/',bootstrap='wake_model_synthetic_fixture_only';
  models.approve(base,0);
  models.activate(models.save({base,key:'synthetic',label:'Test',model:'Test',protocol,parameters:{contextWindow:16384}},1),2);
  const service=new WakeService(repo,models);
  const configure=(changes={},settings={})=>service.configure({settings:{enabled:true,background:false,zone:'UTC',
    quietStart:'',quietEnd:'',dailyRequests:10,dailyTokens:100000,...settings},role,grants:{enabled:true,...grants,...changes}});
  configure();
  const packets=[];
  let args,plain,beforeResponse;
  const transport=async(_url,request)=>{
    if(request.beforeSend)assert.equal(request.beforeSend(),true);
    packets.push(JSON.parse(request.body.toString()));
    beforeResponse?.();
    return new Response(mock(protocol,true,!plain,false,{name:'finish_private_reply',args,id:'test',
      text:JSON.stringify(args)}),{headers:{'content-type':'text/event-stream'}});
  };
  const app=createB2({port:8765,bootstrap,repository:models,transport,core:{register(host,access,headers){
    registerPrivateChat(host,access,models,transport,headers,undefined,{privateOwner:true},
      undefined,...Array(17).fill(undefined),()=>true,undefined,repo.conversations,repo,true);
  }}});
  t.after(async()=>{await app.close();service.close();repo.close();});
  const headers={host:'127.0.0.1:8765',origin:'http://127.0.0.1:8765'};
  const session=await app.inject({method:'POST',url:'/api/v1/b2/session',headers:{...headers,authorization:'Bearer '+bootstrap}});
  assert.equal(session.statusCode,200);
  const ask=async(command,options={})=>{
    args={reply:['See you!'],wakeControl:command,...options.fields};
    plain=options.plain;
    beforeResponse=options.beforeResponse;
    const result=await app.inject({method:'POST',url:'/api/v1/b2/private-chat',
      headers:{...headers,cookie:session.headers['set-cookie'].split(';')[0],'x-snow-csrf':session.json().csrf},
      payload:{turnId,attemptId:randomUUID(),stream:true,chatSource:{role,id},personal:{mcp:true},
        input:{current:{id:turnId,text},history:options.history??[],app:options.app},context:{maxReplies:2}}});
    assert.equal(result.statusCode,200,result.body);
    return JSON.parse(result.body.trim().split('\n\n').at(-1).split('data: ')[1]);
  };
  const sense=(output,options={},change)=>decideSense(role,'UTC',
    [{id:randomUUID(),kind:'weather',at:Date.now()-1000,reason:'rain_started',data:{}}],repo,models,
    async(_url,request)=>{
      assert.ok(request.beforeSend());
      packets.push(JSON.parse(request.body.toString()));
      change?.();
      return new Response(mock(protocol,false,false,false,{text:JSON.stringify(output)}),
        {headers:{'content-type':'application/json'}});
    },undefined,()=>true,new AbortController().signal,undefined,undefined,options,undefined,true);
  function next(message){
    text=message;turnId=randomUUID();id=randomUUID();
    repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id,
      profile:{role,author:'user',text,turnId,createdAt:Date.now()}}]});
  }
  return {ask,sense,next,packets,configure,report:()=>service.configure({role}),state:()=>JSON.stringify(wakeTurn(repo,role)?.context??{}),
    seed:command=>assert.equal(service.turn(role).complete(command),true),
    failWake:()=>contact({role,zone:'UTC'},repo,models,async(_url,request)=>{
      assert.equal(request.beforeSend(),true);
      packets.push(JSON.parse(request.body.toString()));
      return new Response(mock(protocol,false,false,false,{text:'{"decision":"send","text":""}'}),
        {headers:{'content-type':'application/json'}});
    },()=>false,()=>true,undefined,undefined,undefined,undefined,undefined,true),
    clearBusinessEffects:()=>repo.db.exec('DELETE FROM operations'),
    legacyClaim:()=>repo.turnEffects(role,turnId).claim('wake:control')};
}

test('The model sees current mode, the ninth plan and a bounded failure diagnostic without the internal log or default profile',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const f=await fixture(t);
  f.seed(rhythm);
  f.seed({...plan,afterMinutes:1,note:'Old trigger only'});
  for(let i=1;i<=9;i++)f.seed({...plan,afterMinutes:10+i,note:'Upcoming '+i});
  t.mock.timers.tick(60000);
  await f.failWake();
  const system=f.packets[0].messages[0].content;
  assert.match(system,/wakeControl/);
  assert.doesNotMatch(system,/Return exactly|tools or actions/);
  const id=f.report().view.pending[8].id;
  assert.equal((await f.ask({action:'cancel',id})).code,undefined);
  const packet=f.packets[1].messages.find(row=>row.content.startsWith('{"wake":'));
  const {wake}=JSON.parse(packet.content);
  assert.equal(wake.mode,'low');
  assert.equal(wake.modeMinutesLeft,119);
  assert.deepEqual(wake.pending[8],{id,note:'Upcoming 9',inMinutes:18});
  assert.deepEqual(wake.diagnostics,{result:'invalid',minutesAgo:0});
  assert.doesNotMatch(packet.content,/Old trigger only|"history"|"custom"|"claimed"|"sequence"/);
  assert.equal(f.report().view.pending.length,8);
  assert.ok(!f.report().view.pending.some(p=>p.id===id));
  assert.equal(f.packets.length,2);
});

test('A saved custom setting remains queryable before activation and the active profile is complete',async t=>{
  const f=await fixture(t);
  f.seed({action:'custom',profile:{gapMinutes:17},reason:'More space'});
  await f.ask({...rhythm,mode:'custom'});
  const record=packet=>JSON.parse(packet.messages.find(row=>row.content.startsWith('{"wake":')).content).wake;
  assert.deepEqual(record(f.packets[0]).custom,{gapMinutes:17});
  f.next('How is the new rhythm?');
  await f.ask();
  assert.equal(record(f.packets[1]).mode,'custom');
  assert.deepEqual(record(f.packets[1]).custom,f.report().view.custom);
});

test('A private plan cannot repeat when another character clear rebuilds the business operations ledger',async t=>{
  const f=await fixture(t);
  assert.equal((await f.ask(plan)).code,undefined);
  f.clearBusinessEffects();
  assert.equal((await f.ask(plan)).code,'invalid_tool_arguments');
  assert.equal(f.report().view.pending.length,1);
  f.next('A previous version handled this turn.');
  assert.equal(f.legacyClaim(),true);
  assert.equal((await f.ask(plan)).code,'invalid_tool_arguments');
  assert.equal(f.report().view.pending.length,1);
});

test('A Chinese request to cancel a wake exposes only cancellation and keeps other plans private',async t=>{
  const f=await fixture(t);
  assert.equal((await f.ask(plan)).code,undefined);
  const {id}=f.report().view.pending[0];
  f.next('请取消刚才的回访。');
  assert.equal((await f.ask(rhythm)).code,'invalid_tool_arguments');
  assert.equal((await f.ask(plan)).code,'invalid_tool_arguments');
  assert.equal((await f.ask({action:'cancel',id})).code,undefined);
  const packet=JSON.stringify(f.packets.at(-1));
  assert.match(packet,/wakeControl/);
  assert.ok(packet.includes(id));
  assert.doesNotMatch(packet,/afterMinutes|natural waking|回想之前的对话/);
  assert.deepEqual(f.report().view.pending,[]);
  assert.equal(f.report().view.mode,'normal');
  f.next('明天我们再联系。');
  assert.equal((await f.ask(plan)).code,undefined);
  assert.equal(f.report().view.pending.length,1);
});
test('Read-only requests and negated cancellations never offer wake writes',async t=>{
  for(const instruction of ['只读，能取消这个回访吗？','别取消刚才的回访。','不要取消回访。','不取消回访。','取消回访，不要记录。']){
    const f=await fixture(t);
    await f.ask(plan);
    const {id}=f.report().view.pending[0];
    f.next(instruction);
    await f.ask({action:'cancel',id});
    assert.doesNotMatch(JSON.stringify(f.packets.at(-1)),/wakeControl|回想之前的对话/);
    assert.equal(f.report().view.pending.length,1);
  }
});
test('An invalid state transition leaves a regenerated private turn free to make its first successful change',async t=>{
  const f=await fixture(t);
  const result=await f.ask({action:'extend',target:'mode',minutes:10,reason:'Keep resting.'});
  assert.equal(result.code,undefined);
  assert.deepEqual(result.reply.bubbles,['See you!']);
  assert.equal(f.report().view.mode,'normal');
  assert.equal((await f.ask(plan)).code,undefined);
  assert.equal(f.report().view.pending.length,1);
  assert.equal((await f.ask(plan)).code,'invalid_tool_arguments');
  assert.equal(f.report().view.pending.length,1);
});
test('A stale optional control preserves an independently valid send or skip decision',async t=>{
  const f=await fixture(t);
  const wakeControl={action:'cancel',id:'self-expired'};
  const sent=await f.sense({decision:'send',text:'A gentle hello.',wakeControl});
  assert.equal(sent.message?.text,'A gentle hello.');
  assert.deepEqual(await f.sense({decision:'skip',wakeControl}),{});
  assert.deepEqual(f.report().view.pending,[]);
  assert.equal(f.packets.length,2);
});
test('Private wake controls respect a read-only objection in the page history as well as the bound conversation',async t=>{
  const f=await fixture(t);
  f.seed(plan);
  const result=await f.ask(undefined,{history:[{role:'user',text:'只读，不要记录。'}]});
  assert.equal(result.code,undefined);
  assert.equal(f.packets.length,1);
  assert.doesNotMatch(JSON.stringify(f.packets[0]),/wakeControl|回想之前的对话/);
  assert.equal(f.report().view.pending.length,1);
});
test('An app lookup follow-up omits private wake notes and instructions for unavailable write tools',async t=>{
  const f=await fixture(t,'openai-compatible','查一下我的购物订单到哪了？');
  f.seed(plan);
  f.next('再查一下呢？');
  const result=await f.ask(undefined,{plain:true});
  assert.equal(result.code,undefined);
  assert.equal(f.packets.length,1);
  assert.doesNotMatch(JSON.stringify(f.packets[0]),/wakeControl|回想之前的对话/);
  assert.equal(f.report().view.pending.length,1);
});
test('A named sticker, quote and reaction share one private decision with an optional wake plan',async t=>{
  const f=await fixture(t);
  const app={stickers:'[[3,"Wave"]]',reactions:'❤️ 👍'};
  const fields={stickerIndex:3,quotes:[{index:0,refs:['m1']}],reaction:'❤️'};
  const result=await f.ask(plan,{app,fields});
  assert.equal(result.code,undefined);
  assert.deepEqual(result.reply.sticker,{index:3,name:'Wave'});
  assert.equal(result.reply.reaction,'❤️');
  assert.equal(result.reply.chatActions.quotes[0].refs[0].id,'current');
  assert.equal(f.report().view.pending.length,1);
  assert.equal(f.packets.length,1);
});
test('A malformed optional delay keeps a validated named sticker and never authorizes an unknown sticker',async t=>{
  const f=await fixture(t);
  const app={stickers:'[[3,"Wave"]]'};
  const bad={...plan,afterMinutes:0};
  const result=await f.ask(bad,{app,fields:{stickerIndex:3}});
  assert.equal(result.code,undefined);
  assert.deepEqual(result.reply.sticker,{index:3,name:'Wave'});
  assert.deepEqual(result.reply.bubbles,['See you!']);
  assert.equal(f.packets.length,1);
  assert.equal((await f.ask(bad,{app,fields:{stickerIndex:4}})).code,'invalid_tool_arguments');
  assert.deepEqual(f.report().view.pending,[]);
});
test('A malformed delay can be omitted from an otherwise plain reply without consuming a private turn',async t=>{
  const f=await fixture(t);
  const wakeControl={...plan,afterMinutes:0};
  const result=await f.ask(wakeControl);
  assert.equal(result.code,undefined);
  assert.deepEqual(result.reply.bubbles,['See you!']);
  assert.deepEqual(f.report().view.pending,[]);
  assert.equal((await f.ask(plan)).code,undefined);
  assert.equal(f.report().view.pending.length,1);
  assert.equal(f.packets.length,2);
});
test('Valid private insights survive a malformed optional delay while invalid siblings and mixed actions fail',async t=>{
  const f=await fixture(t);
  const control={...plan,afterMinutes:0};
  const insights={thought:'A quiet moment.',perspective:'Taking it slowly.',wish:'Talk soon.'};
  const valid=await f.ask(control,{fields:{insights}});
  assert.equal(valid.code,undefined);
  assert.deepEqual(valid.reply.bubbles,['See you!']);
  assert.deepEqual(valid.reply.insights,insights);
  assert.equal((await f.ask(control,{fields:{insights:{unexpected:'value'}}})).code,'invalid_tool_arguments');
  assert.equal((await f.ask(control,{fields:{insights,action:{}}})).code,'invalid_tool_arguments');
  assert.equal((await f.ask({...control,role:'other'},{fields:{insights}})).code,'invalid_tool_arguments');
  assert.equal((await f.ask({...control,note:'Heart rate 106'},{fields:{insights}})).code,'invalid_tool_arguments');
  assert.deepEqual(f.report().view.pending,[]);
  assert.equal((await f.ask(plan)).code,undefined);
});
test('A bad duration does not erase a standalone proactive message or relax mixed-write checks',async t=>{
  const f=await fixture(t);
  const wakeControl={...rhythm,minutes:'an hour'};
  const message={decision:'send',text:'Hello.',wakeControl};
  assert.equal((await f.sense(message)).message?.text,'Hello.');
  assert.deepEqual(await f.sense({decision:'skip',wakeControl}),{});
  assert.equal(f.report().view.mode,'normal');
  await assert.rejects(f.sense({...message,memory:{event:1,summary:'Sample'}}));
  await assert.rejects(f.sense({...message,wakeControl:{...wakeControl,role:'elsewhere'}}));
  await assert.rejects(f.sense({...message,text:''}));
});
test('A sensor choice with wake controls has one consistent output contract',async t=>{
  const f=await fixture(t);
  await f.sense({decision:'skip'});
  const prompt=f.packets[0].messages[0].content;
  assert.match(prompt,/wakeControl/);
  assert.doesNotMatch(prompt,/tools or other actions/);
});
test('Without time awareness the wake record uses relative durations while sensor records retain measurement times',async t=>{
  const f=await fixture(t);
  await f.ask(plan);
  f.next('What about later?');
  await f.ask(rhythm);
  await f.sense({decision:'skip'});
  for(const packet of f.packets){
    const record=packet.messages.filter(m=>m.role==='user').map(m=>{try{return JSON.parse(m.content)}catch{return {}}}).find(row=>row.wake);
    assert.ok(record);
    assert.doesNotMatch(JSON.stringify(record.wake),/"(?:now|at|modeExpiresAt|expiresAt|since)":/);
    if(record.observations)assert.ok(record.observations[0].observedAt);
  }
  assert.match(JSON.stringify(f.packets[1]),/inMinutes/);
  assert.match(JSON.stringify(f.packets[2]),/modeMinutesLeft/);
});

for(const protocol of ['openai-compatible','anthropic-native','gemini-native']){
  test(protocol+' private chat schedules once in the same reply and excludes controls from the visible result',async t=>{
    const f=await fixture(t,protocol);
    const result=await f.ask(plan);
    assert.equal(result.code,undefined,JSON.stringify(result));
    assert.equal(f.packets.length,1);
    assert.equal(result.calls,1);
    assert.match(JSON.stringify(f.packets[0]),/wakeControl/);
    assert.deepEqual(result.reply.bubbles,['See you!']);
    assert.doesNotMatch(JSON.stringify(result),/回想之前的对话|wakeControl/);
    assert.ok(f.state().includes(plan.note));
    const second=await f.ask(plan);
    assert.equal(second.code,'invalid_tool_arguments');
    assert.equal(f.packets.length,2);
    assert.equal(f.state().split(plan.note).length,2);
  });
}
test('plain chat without either control grant carries no wake prompt or record',async t=>{
  const f=await fixture(t);
  f.configure({plan:false,rhythm:false});
  const result=await f.ask();
  assert.deepEqual(result.reply.bubbles,['See you!']);
  assert.equal(f.packets.length,1);
  assert.doesNotMatch(JSON.stringify(f.packets[0].messages),/wake records|wakeControl|diagnostics/);
});
test('one account chat delivers all 32 long missed notes without a follow-up request',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const f=await fixture(t);
  for(let i=0;i<32;i++)f.seed({...plan,afterMinutes:1,note:'回访'+i+'长'.repeat(230)});
  t.mock.timers.tick(181000);
  const reply=await f.ask();
  assert.equal(reply.code,undefined);assert.equal(f.packets.length,1);
  const record=f.packets[0].messages.find(m=>m.content.startsWith('{"wake":'));
  assert.ok(record,'the whole wake record must not disappear');
  const {missed}=JSON.parse(record.content).wake;
  assert.equal(missed.length,32);
  assert.equal(new Set(missed.map(m=>m.id)).size,32);
  assert.equal(f.report().view.missed.length,32-missed.length);
  assert.ok(f.report().view.missed.every(item=>!missed.some(m=>m.id===item.id)));
});
test('an unrelated wake edit never blocks ordinary chat or causes another request',async t=>{
  const f=await fixture(t);
  const result=await f.ask(undefined,{beforeResponse:()=>f.configure({},{quietStart:'04:00',quietEnd:'05:00'})});
  assert.equal(result.code,undefined);
  assert.deepEqual(result.reply.bubbles,['See you!']);
  assert.equal(f.packets.length,1);
  const second=await f.ask(undefined,{beforeResponse:()=>f.seed(plan)});
  assert.equal(second.code,undefined);
  assert.equal(f.packets.length,2);
  assert.equal(f.report().view.pending.length,1);
});
test('The rhythm grant alone cannot schedule a return. A revoked grant invalidates the in-flight turn.',async t=>{
  const f=await fixture(t);
  f.configure({plan:false});
  assert.equal((await f.ask(plan)).code,'invalid_tool_arguments');
  assert.doesNotMatch(JSON.stringify(f.packets[0]),/afterMinutes/);
  f.configure();
  const result=await f.ask(plan,{beforeResponse:()=>f.configure({plan:false})});
  assert.equal(result.code,'app_tool_permission_denied');
  assert.equal(f.packets.length,2);
  f.configure();
  assert.ok(!f.state().includes(plan.note));
});
test('Plain reply data cannot smuggle a command. A read-only conversation cannot save a future note.',async t=>{
  const f=await fixture(t);
  await f.ask(plan,{plain:true});
  assert.ok(!f.state().includes(plan.note));
  const read=await fixture(t,'openai-compatible','只读，不要记录这段话。');
  await read.ask(plan);
  assert.doesNotMatch(JSON.stringify(read.packets[0]),/wakeControl/);
  assert.ok(!read.state().includes(plan.note));
});
test('The first private chat after suspension learns about overdue appointments once, even before the next poll',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const f=await fixture(t);
  assert.equal((await f.ask(plan)).code,undefined);
  t.mock.timers.tick(20*60_000);
  assert.equal((await f.ask()).code,undefined);
  const context=f.packets[1].messages.map(m=>m.content).find(s=>s.startsWith('{"wake":'));
  assert.ok(context);
  const {pending,missed}=JSON.parse(context).wake;
  assert.deepEqual(pending,[]);
  assert.equal(missed.length,1);
  assert.equal(missed[0].note,plan.note);
  assert.equal(missed[0].lateMinutes,5);
  assert.equal((await f.ask()).code,undefined);
  assert.ok(!JSON.stringify(f.packets[2]).includes(plan.note));
  assert.equal(f.packets.length,3);
});
test('A precise sense event survives silent mode, permits a silent plan, and consumes exactly the last budget slot',async t=>{
  const f=await fixture(t);
  f.configure({},{dailyRequests:1});
  assert.equal((await f.ask({...rhythm,mode:'silent'})).code,undefined);
  assert.deepEqual(await f.sense({decision:'skip',wakeControl:plan}),{});
  assert.ok(f.state().includes(plan.note));
  assert.equal(f.report().view.mode,'silent');
  assert.deepEqual(f.report().usage,{requests:1,tokens:10});
  assert.deepEqual(await f.sense({decision:'send',text:'Again?'}),{});
  assert.equal(f.packets.length,2);
});
test('Turning off the exact sense source suppresses the model, and expiry re-enables it',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const f=await fixture(t);
  const disable={action:'source',source:'sense',enabled:false,minutes:1,reason:'Concentrating'};
  assert.equal((await f.ask(disable)).code,undefined);
  assert.deepEqual(await f.sense({decision:'send',text:'Hi'}),{});
  assert.equal(f.packets.length,1);
  t.mock.timers.tick(61_000);
  assert.equal((await f.sense({decision:'send',text:'Hi'})).message.text,'Hi');
  assert.equal(f.packets.length,2);
});
test('Sense honors in-flight revocation, rejects mixed writes and leaves the habit send-only contract intact',async t=>{
  const f=await fixture(t);
  const send={decision:'send',text:'Hello'};
  assert.deepEqual(await f.sense({...send,wakeControl:plan},{},()=>f.configure({plan:false})),{});
  f.configure();
  await assert.rejects(f.sense({...send,wakeControl:plan,memory:{event:1,summary:'Sample'}}));
  const habit={habit:[{date:'2026-12-27'}]};
  assert.equal((await f.sense(send,habit)).message.text,'Hello');
  assert.doesNotMatch(JSON.stringify(f.packets.at(-1)),/wakeControl/);
  await assert.rejects(f.sense({...send,wakeControl:plan},habit));
  assert.deepEqual(await f.sense(send,habit,()=>f.configure({enabled:false})),{});
  assert.equal(f.packets.length,5);
  f.configure();
  assert.ok(!f.state().includes(plan.note));
});
test('An account that did not opt into Wake keeps the original sense decision and incurs no Wake budget charge',async t=>{
  const f=await fixture(t);
  f.configure({enabled:false});
  assert.equal((await f.sense({decision:'send',text:'Hello'})).message.text,'Hello');
  assert.doesNotMatch(JSON.stringify(f.packets[0]),/wakeControl|afterMinutes/);
  assert.deepEqual(f.report().usage,{requests:0,tokens:0});
});
test('A sense wake cannot retain coordinates or biometric readings as a self-note or a control reason',async t=>{
  const f=await fixture(t);
  for(const wakeControl of [{...plan,note:'Walk at 0.0001, 0.0002'},{...rhythm,reason:'心率为１０１'}]){
    await assert.rejects(f.sense({decision:'skip',wakeControl}),{code:'invalid_upstream_reply'});
  }
  assert.equal(f.packets.length,2);
  assert.deepEqual(f.report().view.pending,[]);
  assert.equal(f.report().view.mode,'normal');
  assert.doesNotMatch(JSON.stringify(f.report().view),/0\.0001|心率/);
});

test('wake heart accepts only a feeling without requiring a gesture',()=>{
  const heart={first:'I feel hopeful.'};
  assert.deepEqual(readWakeReply(JSON.stringify({decision:'skip',heart})),{answer:{decision:'skip'},heart});
  assert.equal(readWakeReply(JSON.stringify({decision:'skip',heart:{first:'x'.repeat(101)}})).heart,undefined);
});

test('heart rejects analysis, sensitive readings and oversized content without losing a valid decision',()=>{
  const reply={decision:'send',text:'Hello'};
  for(const heart of [{first:'Analysis: do this',third:'He waves.'},{first:'I miss her.',third:'He waves.',reasoning:'private'},
    {first:'<think>test</think>',third:'He waves.'},{first:'x'.repeat(100),third:'y'},{first:'I see 80 bpm.',third:'He waves.'}]){
    assert.deepEqual(readWakeReply(JSON.stringify({...reply,heart})),{answer:reply,heart:undefined});
  }
  const heart={first:'想'.repeat(99),third:'笑'};
  assert.deepEqual(readWakeReply(JSON.stringify({...reply,heart})),{answer:reply,heart});
});
