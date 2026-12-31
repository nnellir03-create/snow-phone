import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import Fastify from 'fastify';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {contact} from '../dist/core/account-jobs.js';
import {SenseAccess} from '../dist/core/sense.js';
import {SenseHub} from '../dist/core/sense-device.js';
import {registerTimedWork} from '../dist/core/timed-work.js';
import {WakeService} from '../dist/core/wake-service.js';

const openedAt=Date.parse('2031-05-01T23:58:00Z'),role='a',zone='Asia/Hong_Kong',minute=60000;
const settings={enabled:true,background:false,zone,quietStart:'',quietEnd:'',dailyRequests:20,dailyTokens:100000};
const grants={enabled:true,rhythm:true,plan:true};

async function fixture(t,config=settings,permissions=grants,history,parameters={contextWindow:16384}){
  t.mock.timers.enable({apis:['Date'],now:openedAt});
  const app=Fastify(),db=new DatabaseSync(':memory:'),repo=new ProfileRepository(':memory:'),models=new ConfigRepository(':memory:');
  const wake=new WakeService(repo,models);
  t.after(async()=>{await app.close();wake.close();models.close();repo.close();db.close();});
  db.exec("CREATE TABLE accounts(id TEXT PRIMARY KEY);CREATE TABLE devices(digest TEXT PRIMARY KEY,owner TEXT,expires INTEGER);INSERT INTO accounts VALUES('synthetic')");
  db.prepare("INSERT INTO devices VALUES('session','synthetic',?)").run(openedAt+86400000);
  const host='synthetic.example',origin='https://'+host,base=origin+'/v1/';
  const hub=new SenseHub(db,()=> 'session',()=>assert.fail('No external lookup'));
  hub.register(app,origin);
  repo.db.exec("INSERT INTO imports(digest,summary,apps_summary,conversation_summary) VALUES('mock','{}','{}','{}')");
  const grant=on=>repo.save('char',role,repo.get('char',role)?.revision??0,{name:'Synthetic',permissions:{0:true,14:on}},randomUUID(),randomUUID());
  grant(true);
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:0,value:{toggle0:true,interval:60,...(history!==undefined&&{history})}});
  repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id:'anchor',
    profile:{role,author:'user',text:'Hello',createdAt:openedAt-minute}}]});
  models.approve(base,0);
  models.activate(models.save({base,key:'fixture',label:'Test',model:'mock',protocol:'openai-compatible',parameters},1),2);
  wake.configure({role,settings:config,grants:permissions});
  const calls=[],access={authorize(){}},active=()=>true,model={reply:{decision:'skip'}};
  const transport=async(_,request)=>{
    if(model.unsent)throw Error('Synthetic connection failed');
    assert.equal(request.beforeSend(),true);
    assert.equal(Object.hasOwn(JSON.parse(request.body),'max_tokens'),false);
    const {messages}=JSON.parse(request.body);
    model.instruction=messages.find(row=>row.role==='system').content;
    calls.push(JSON.parse(messages.find(row=>row.role==='user').content));
    await model.onSend?.();
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(model.reply)}}]});
  };
  const sense=new SenseAccess(hub,'synthetic',repo,active);
  const claim=()=>assert.fail('Autonomous contact must not claim a fixed interval');
  registerTimedWork(app,access,repo,active,sense);
  sense.register(app,access,models,transport,undefined,undefined,claim,true);
  const post=async(url,payload,headers={},status=200)=>{
    const res=await app.inject({method:'POST',url,headers:{host,origin,...headers},payload});
    assert.equal(res.statusCode,status,res.body);
    return res.json();
  };
  let token;
  const pair=async()=>{
    const {code}=await post('/api/v1/b2/sense',{action:'pairing'});
    token=(await post('/api/sense/pair',{code})).token;
  };
  await pair();
  const sync=(at=Date.now())=>post('/api/sense/sync',{samples:[{kind:'sleep',at,source:'xiaomi',data:{napMinutes:25}}]},{'x-sp-sense':token});
  const list=async()=> (await post('/api/v1/b2/timed-work',{zone,openedAt})).tasks.map(item=>item.kind);
  const check=(status,format)=>post('/api/v1/b2/sense-contact',{role,zone,openedAt,format},{},status);
  const run=format=>contact({role,zone,openedAt,format},repo,models,transport,claim,active,undefined,undefined,undefined,undefined,undefined,true);
  const command=cmd=>assert.equal(wake.turn(role).complete(cmd),true);
  const state=()=>wake.read(role).state;
  return {post,sync,list,check,run,command,calls,wake,grant,model,state,pair,repo};
}

test('quiet hours beginning in flight discard the reply and its optional control without replay',async t=>{
  const f=await fixture(t,{...settings,quietStart:'07:59',quietEnd:'08:00'});
  t.mock.timers.tick(59000);
  await f.sync();
  f.model.reply={decision:'send',text:'Hello',wakeControl:{action:'schedule',afterMinutes:1,note:'Follow up'}};
  f.model.onSend=()=>t.mock.timers.tick(1000);
  assert.deepEqual(await f.check(),{handled:true});
  assert.deepEqual(f.state().pending,[]);
  assert.match(f.state().history[0].detail,/ · discarded$/);
  t.mock.timers.tick(minute);
  assert.deepEqual(await f.check(),{});
  assert.equal(f.calls.length,1);
});

test('changing quiet hours before the first poll and re-pairing cannot replay a suppressed sample',async t=>{
  const f=await fixture(t,{...settings,quietStart:'23:00',quietEnd:'08:00'});
  t.mock.timers.tick(30000);
  const stamp=Date.now();
  await f.sync(stamp);
  t.mock.timers.tick(1000);
  f.wake.configure({settings});
  assert.equal((await f.list()).includes('sense'),false);
  assert.deepEqual(await f.check(),{});
  await f.pair();
  await f.sync(stamp);
  assert.equal((await f.list()).includes('sense'),false);
  assert.deepEqual(await f.check(),{});
  assert.deepEqual(f.calls,[]);
  assert.equal(f.state().history.filter(e=>e.kind==='policy_suppressed').length,1);
});

test('a new role grant cannot revive samples received before it was enabled',async t=>{
  const f=await fixture(t);
  f.wake.configure({role,grants:{...grants,enabled:false}});
  t.mock.timers.tick(minute);
  await f.sync();
  t.mock.timers.tick(1000);
  f.wake.configure({role,grants});
  assert.equal((await f.list()).includes('sense'),false);
  assert.deepEqual(await f.check(),{});
  assert.deepEqual(f.calls,[]);
});

test('an observation received during overnight quiet hours stays suppressed even without rhythm control',async t=>{
  const f=await fixture(t,{...settings,quietStart:'23:00',quietEnd:'08:00'},{...grants,rhythm:false});
  t.mock.timers.tick(90000);
  await f.sync();
  assert.equal((await f.list()).includes('sense'),false);
  assert.deepEqual(await f.check(),{});
  t.mock.timers.tick(30000);
  assert.equal((await f.list()).includes('sense'),false);
  assert.deepEqual(await f.check(),{});
  assert.deepEqual(f.calls,[]);
  await f.sync();
  assert.deepEqual(await f.check(),{handled:true});
  assert.equal(f.calls.length,1);
});

test('the two-minute Wake window starts at device receipt and stale changes are settled once',async t=>{
  const f=await fixture(t);
  t.mock.timers.tick(minute);
  await f.sync(openedAt-60*minute);
  t.mock.timers.tick(2*minute);
  assert.ok((await f.list()).includes('sense'));
  t.mock.timers.tick(1);
  assert.equal((await f.list()).includes('sense'),false);
  assert.deepEqual(f.state().history,[]);
  assert.deepEqual(await f.check(),{});
  assert.deepEqual(await f.check(),{});
  assert.deepEqual(f.state().history.map(item=>[item.kind,item.detail]),[['missed','sense']]);
  assert.deepEqual(f.calls,[]);
});

test('fixed interval roles keep the original observation lifetime and no Wake history',async t=>{
  const f=await fixture(t,settings,{...grants,enabled:false});
  t.mock.timers.tick(minute);
  await f.sync();
  t.mock.timers.tick(3*minute);
  assert.ok((await f.list()).includes('sense'));
  assert.deepEqual(await f.check(),{handled:true});
  assert.equal(f.calls.length,1);
  assert.deepEqual(f.state().history,[]);
});

test('a clock run settles a suppressed source once without persisting observation details',async t=>{
  const f=await fixture(t);
  f.command({action:'mode',mode:'silent',minutes:10,reason:'Focus'});
  f.command({action:'source',source:'sense',enabled:false,minutes:2,reason:'Focus'});
  t.mock.timers.tick(minute);
  await f.sync();
  const initial=f.state().history;
  assert.deepEqual(await f.list(),['idle']);
  assert.deepEqual(f.state().history,initial);
  await f.run();
  t.mock.timers.tick(minute);
  await f.run();
  assert.deepEqual(await f.check(),{});
  assert.deepEqual(f.state().history.filter(e=>e.kind==='policy_suppressed').map(e=>e.detail),['sense']);
  assert.equal(f.state().lastRun,undefined);
  assert.doesNotMatch(JSON.stringify(f.state()),/napMinutes|nap_recorded|xiaomi/);
  assert.deepEqual(f.calls,[]);
});

test('send and skip update the same role history and recovery clock only after dispatch',async t=>{
  const f=await fixture(t);
  t.mock.timers.tick(minute);
  await f.sync();
  f.model.unsent=true;
  await f.check(500);
  assert.equal(f.state().lastRun,undefined);
  f.model.unsent=false;
  t.mock.timers.tick(minute);
  assert.deepEqual(await f.check(),{handled:true});
  assert.equal(f.state().lastRun,Date.now());
  assert.match(f.state().history[0].detail,/^sense-\d+ · skip$/);
  t.mock.timers.tick(minute);
  await f.sync();
  f.model.reply={decision:'send',text:'How are you?'};
  assert.equal((await f.check()).message.text,'How are you?');
  assert.equal(f.state().lastRun,Date.now());
  assert.match(f.state().history[0].detail,/^sense-\d+ · send$/);
  assert.equal(f.state().history.filter(e=>e.kind==='sense').length,2);
  assert.doesNotMatch(JSON.stringify(f.state()),/napMinutes|nap_recorded|xiaomi|How are you/);
});

test('the foreground combines an exact plan and a simultaneous sense event into one decision',async t=>{
  const f=await fixture(t);
  f.command({action:'mode',mode:'silent',minutes:10,reason:'Focus'});
  f.command({action:'schedule',afterMinutes:1,note:'Return as promised'});
  t.mock.timers.tick(minute);
  await f.sync();
  assert.deepEqual(await f.list(),['sense','idle']);
  assert.deepEqual(await f.check(),{handled:true});
  assert.equal(f.calls[0]?.wake.trigger.kind,'self');
  assert.equal(f.calls[0].wake.trigger.note,'Return as promised');
  assert.deepEqual(f.calls[0].triggers,['sense','self']);
  assert.equal(f.calls[0].observations[0].reason,'nap_recorded');
  assert.deepEqual(await f.list(),[]);
  assert.deepEqual(await f.check(),{});
  await f.run();
  assert.equal(f.calls.length,1);
  assert.equal(f.wake.configure({role}).usage.requests,1);
  assert.equal(f.state().history.filter(e=>e.kind==='result').length,1);
  assert.deepEqual(f.state().pending,[]);
  assert.deepEqual(f.wake.configure({role}).view.missed,[]);
});

test('muted observations are skipped after expiry and fresh ones require a current device grant',async t=>{
  const f=await fixture(t);
  f.command({action:'source',source:'sense',enabled:false,minutes:1,reason:'Focus'});
  t.mock.timers.tick(59000);
  await f.sync();
  t.mock.timers.tick(1000);
  assert.equal((await f.list()).includes('sense'),false);
  assert.deepEqual(await f.check(),{});
  await f.sync();
  assert.ok((await f.list()).includes('sense'));
  f.grant(false);
  assert.deepEqual(await f.check(),{});
  assert.deepEqual(f.calls,[]);
});

test('a muted latest observation never exposes an older change of the same kind on the next poll',async t=>{
  const f=await fixture(t);
  t.mock.timers.tick(1000);
  await f.sync();
  t.mock.timers.tick(1000);
  f.command({action:'source',source:'sense',enabled:false,minutes:1,reason:'Focus'});
  t.mock.timers.tick(1000);
  await f.sync();
  t.mock.timers.tick(minute);
  assert.equal((await f.list()).includes('sense'),false);
  assert.deepEqual(await f.check(),{});
  assert.deepEqual(f.calls,[]);
  await f.sync();
  assert.deepEqual(await f.check(),{handled:true});
  assert.equal(f.calls.length,1);
});

for(const kind of ['image','voice'])test('sense contact accepts the same enabled media and split settings: '+kind,async t=>{
  const f=await fixture(t);
  t.mock.timers.tick(minute);
  await f.sync();
  const media={kind,bubbleIndex:1,...(kind==='image'&&{description:'Rain on a window'})};
  f.model.reply={decision:'send',text:['Morning','How was your night?'],media};
  const result=await f.check(200,{limit:2,texting:true,media:[kind]});
  assert.equal(result.message.text,'Morning');
  assert.deepEqual(result.following,['How was your night?']);
  assert.deepEqual(result.media,media);
  assert.equal(f.calls.length,1);
});

for(const [label,choice,valid] of [
  ['ordinary message over 300 characters',{text:'A'.repeat(401)},true],
  ['split voice',{text:['Hi','Good morning'],media:{kind:'voice',bubbleIndex:1}},true],
  ['sticker',{text:'Hello',stickerIndex:0},true],
  ['unlisted sticker',{text:'Hello',stickerIndex:3},false],
  ['disabled image',{text:'Hello',media:{kind:'image',bubbleIndex:0,description:'Sea'}},false],
  ['extra bubble',{text:['One','Two','Three']},false],
  ['missing bubble',{text:'Hey',media:{kind:'voice',bubbleIndex:1}},false]
])test('idle contact checks private chat delivery preferences: '+label,async t=>{
  const f=await fixture(t);
  f.command({action:'schedule',afterMinutes:1,note:'Check in'});
  t.mock.timers.tick(minute);
  f.model.reply={decision:'send',...choice};
  const result=await f.run({limit:2,texting:true,media:['voice'],stickers:[[0,'Wave']]});
  assert.equal(f.calls.length,1);
  if(!valid)return assert.deepEqual(result,{});
  assert.equal(result.message.text,Array.isArray(choice.text)?choice.text[0]:choice.text);
  if(choice.media)assert.deepEqual(result.media,choice.media);
  if(choice.stickerIndex===0)assert.deepEqual(result.sticker,{index:0,name:'Wave'});
});

test('zero private history omits the anchor from the model without losing the trigger',async t=>{
  const f=await fixture(t,settings,grants,0);
  f.command({action:'schedule',afterMinutes:1,note:'Check in'});
  t.mock.timers.tick(minute);
  await f.run({limit:1,texting:false,media:[]});
  assert.deepEqual(f.calls[0].history,[]);
});

test('the selected private history keeps all bubbles of the last turn',async t=>{
  const f=await fixture(t,settings,grants,1);
  const messages=['Question','First','Second'].map((text,i)=>({id:randomUUID(),profile:{
    role,author:i?'char':'user',text,createdAt:openedAt+i
  }}));
  for(const row of messages)f.repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[row]});
  f.command({action:'schedule',afterMinutes:1,note:'Check in'});
  t.mock.timers.tick(minute);
  await f.run({limit:2,texting:true,media:[]});
  assert.deepEqual(f.calls[0].history.map(m=>m.text),['Question','First','Second']);
});

test('wake heart shares a skip or send and replaces only on valid completion',async t=>{
  const f=await fixture(t),heart={first:'I miss her.',third:'He looks at the phone.'};
  f.command({action:'schedule',afterMinutes:1,note:'Check in'});
  t.mock.timers.tick(minute);
  f.model.reply={decision:'skip',heart};
  const one={...heart,at:Date.now()};
  assert.deepEqual(await f.run(),{heart:one});
  assert.match(f.model.instruction,/first-person thought.*specific.*mood.*at most 100 characters.*Omit gestures, actions, stage directions, reasoning and private details/);
  assert.doesNotMatch(f.model.instruction,/"third":/);
  assert.equal(f.calls.length,1);
  t.mock.timers.tick(minute);
  await f.sync();
  f.model.reply={decision:'send',text:'Hello',heart:{first:'I feel better.'}};
  const next=await f.check();
  assert.match(f.model.instruction,/first-person thought.*specific.*mood.*at most 100 characters.*Omit gestures, actions, stage directions, reasoning and private details/);
  assert.doesNotMatch(f.model.instruction,/"third":/);
  assert.equal(next.message.text,'Hello');
  assert.deepEqual(next.heart,{...f.model.reply.heart,at:Date.now()});
  assert.equal(f.calls.length,2);
  const poll=()=>f.post('/api/v1/b2/timed-work',{zone,openedAt});
  assert.deepEqual((await poll()).hearts[0].heart,next.heart);
  assert.equal(f.repo.conversations.list(role,10).items.length,1);
  f.repo.save('char',role,f.repo.get('char',role).revision,{name:'Synthetic',permissions:{0:false}},randomUUID(),randomUUID());
  assert.deepEqual((await poll()).hearts,[]);
});

for(const history of [0,1])test('read-only scope survives a reduced history of '+history,async t=>{
  const f=await fixture(t,settings,grants,history);
  for(const [i,text] of ['只读，不要记录。','Hello again'].entries()){
    const id=randomUUID();
    f.repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id,profile:{id,role,author:'user',text,createdAt:openedAt+i}}]});
  }
  t.mock.timers.tick(minute);
  const turn=f.wake.turn(role);
  assert.equal(turn.plan,false);
  assert.equal(turn.rhythm,false);
  assert.equal(turn.complete({action:'schedule',afterMinutes:1,note:'Blocked'}),false);
  assert.deepEqual(f.state().pending,[]);
  assert.doesNotMatch(JSON.stringify(f.repo.contactCandidate(role).context.history),/只读/);
});

test('an explicit daily limit cannot admit an unknown output ceiling',async t=>{
  const f=await fixture(t,settings,grants,0,{});
  f.command({action:'schedule',afterMinutes:1,note:'Check in'});
  t.mock.timers.tick(minute);
  assert.deepEqual(await f.run(),{});
  assert.equal(f.calls.length,0);
  assert.equal(f.wake.configure({role}).usage.requests,0);
});
test('no global or daily output ceiling keeps the model request uncapped',async t=>{
  const f=await fixture(t,{...settings,dailyTokens:null},grants,0,{});
  f.command({action:'schedule',afterMinutes:1,note:'Check in'});
  t.mock.timers.tick(minute);
  await f.run();
  assert.equal(f.calls.length,1);
});
for(const first of ['sense','wake'])test('Independent sensing and a promised wake both complete, first '+first,async t=>{
  const f=await fixture(t);
  f.command({action:'schedule',afterMinutes:1,note:'Return as promised'});
  t.mock.timers.tick(minute);
  await f.sync();
  assert.deepEqual(await f.list(),['sense','idle']);
  const started=Promise.withResolvers(),resume=Promise.withResolvers();
  f.model.reply={decision:'send',text:'Hello again'};
  f.model.onSend=()=>{if(f.calls.length===1){started.resolve();return resume.promise;}};
  const check=()=>f.post('/api/v1/b2/sense-contact',{role,zone,openedAt,independent:true});
  const pending=first==='sense'?check():f.run();
  await Promise.race([started.promise,pending.then(()=>{throw Error('First trigger did not start')})]);
  let other;
  try{
    other=await (first==='sense'?f.run():check());
    const m=other.message;
    f.repo.conversations.saveMessages(role,m.id,{action:'append',messages:[{id:m.id,profile:m}]});
  }finally{resume.resolve();}
  assert.equal(other.message?.text,'Hello again');
  assert.equal((await pending).message?.text,'Hello again');
  assert.equal(f.calls.length,2);
  assert.equal(f.wake.configure({role}).usage.requests,2);
  assert.equal(f.state().history.filter(e=>e.kind==='result').length,2);
  assert.deepEqual(f.state().pending,[]);
  assert.deepEqual(f.wake.configure({role}).view.missed,[]);
});
test('An independent sensing reply cannot hide a new user message from an in-flight wake',async t=>{
  const f=await fixture(t,settings,grants,4);
  f.command({action:'schedule',afterMinutes:1,note:'Return as promised'});
  t.mock.timers.tick(minute);
  await f.sync();
  const started=Promise.withResolvers(),resume=Promise.withResolvers();
  f.model.reply={decision:'send',text:'Hello again'};
  f.model.onSend=()=>{if(f.calls.length===1){started.resolve();return resume.promise;}};
  const pending=f.run();
  await Promise.race([started.promise,pending.then(()=>{throw Error('Wake did not start')})]);
  try{
    const {message}=await f.post('/api/v1/b2/sense-contact',{role,zone,openedAt,independent:true});
    assert.equal(message.text,'Hello again');
    f.repo.conversations.saveMessages(role,message.id,{action:'append',messages:[{id:message.id,profile:message}]});
    const id=randomUUID();
    f.repo.conversations.saveMessages(role,id,{action:'append',messages:[{id,profile:{id,role,author:'user',text:'Wait a moment',createdAt:Date.now()+1}}]});
  }finally{resume.resolve();}
  assert.deepEqual(await pending,{});
  assert.equal(f.calls.length,2);
});
