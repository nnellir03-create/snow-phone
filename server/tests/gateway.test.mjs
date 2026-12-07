import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {test} from 'node:test';
import {buildGateway} from '../dist/app.js';
import {GatewayError, MAX_MEDIA_BYTES} from '../dist/contracts.js';
import {MockProvider} from '../dist/providers.js';
import {importLegacySettings} from '../dist/registry.js';

const origin = 'http://127.0.0.1:8766';
const token = 'synthetic_bootstrap_for_tests_only_1234';
const pre = '/api/v1/ai';
const fixtures = JSON.parse(readFileSync(new URL('./fixtures/scenes.json', import.meta.url), 'utf8'));
const textProfile = {id:'general', kind:'text', provider:'mock', model:'test-text', capabilities:['models','text','stream'],
  parameters:['temperature','topP','frequency','presence'], outputField:'max_completion_tokens'};
const voice = {id:'voice', kind:'voice', provider:'mock', model:'test-voice', capabilities:['tts','stt'], voiceId:'default-voice'};
const picture = {id:'picture', kind:'image', provider:'mock', model:'test-image', capabilities:['image']};
const config = {profiles:[textProfile, {...textProfile,id:'forum',model:'forum-text'}, voice, picture],
  defaults:{text:'general',voice:'voice',image:'picture'}, bindings:{'forum-generate':'forum'}};

function setup(t, options = {}) {
  const app = buildGateway({origin, bootstrap:token, modelConfig:config, ...options});
  t.after(() => app.close());
  return app;
}
async function headers(app) {
  const response = await app.inject({method:'POST',url:pre+'/session',headers:{host:new URL(origin).host,origin,authorization:'Bearer '+token}});
  assert.equal(response.statusCode,200);
  assert.match(response.headers['set-cookie'], /HttpOnly; SameSite=Strict/);
  return {host:new URL(origin).host, origin, cookie:response.headers['set-cookie'].split(';')[0], 'x-snow-csrf':response.json().csrf};
}
const post = (app, auth, route, payload) => app.inject({method:'POST',url:pre+route,headers:auth,payload});
const get = (app, auth, route) => app.inject({method:'GET',url:pre+route,headers:auth});
const fixture = (index=0, extra={}) => ({...structuredClone(fixtures[index]),turnId:randomUUID(),...extra});
const code = response => response.json().error.code;

test('mock fixtures route defaults and bindings, map zeros, report section budgets, and deduplicate input', async t => {
  const seen = [];
  class Inspect extends MockProvider {
    call(input) { seen.push(input); return super.call(input); }
  }
  const app = setup(t, {providers:{mock:new Inspect()}});
  const auth = await headers(app);
  for (let index=0;index<fixtures.length;index++) {
    const params = index === 0 ? {temperature:0,topP:0,frequency:0,presence:0,tokens:900,history:0} : undefined;
    const payload = fixture(index, {parameters:params});
    const response = await post(app, auth, '/text', payload);
    assert.equal(response.statusCode,200,response.body);
    const result = response.json();
    assert.equal(result.model,index===1?'forum-text':'test-text');
    assert.equal(result.mock,true);
    assert.equal(result.requestId,response.headers['x-request-id']);
    const inspected = await get(app, auth, '/requests/'+result.requestId);
    assert.equal(inspected.statusCode,200);
    const details = inspected.json();
    assert.equal(details.turnId,payload.turnId);
    assert.equal(details.calls,1);
    assert.equal(details.usageSource,'estimate');
    assert.equal(details.tokenSections.memory,0);
    assert.equal(details.tokenSections.worldbook>0,index>=2);
    assert.equal(details.estimationSource,'utf8_byte_upper_bound');
    for(const term of ['今天下雪','合成角色','合成世界书','合成书']) assert.ok(!inspected.body.includes(term));
  }
  assert.deepEqual(seen[0].parameters,{temperature:0,top_p:0,frequency_penalty:0,presence_penalty:0,max_completion_tokens:900});
  assert.deepEqual(seen[1].parameters,{max_completion_tokens:1024});
  assert.equal(seen[0].messages.filter(m=>m.content==='生成一条桌面留言').length,1);
  assert.ok(!seen[0].messages.some(m=>m.content==='今天下雪'));
  const positive = await post(app,auth,'/text',fixture());
  assert.equal(positive.statusCode,200);
  assert.equal(seen.at(-1).messages.filter(m=>m.content==='生成一条桌面留言').length,1);
  assert.ok(seen.at(-1).messages.some(m=>m.content==='今天下雪'));
  const stranger = fixture(2);
  stranger.input.app.actorKind='stranger';
  assert.equal((await post(app,auth,'/text',stranger)).statusCode,200);
  assert.ok(!seen.at(-1).messages.some(m=>m.content.includes('合成世界书')));
});

test('configuration, listing and generation expose distinct results and protect credential references', async t => {
  const app = setup(t);
  const auth = await headers(app);
  let res = await get(app,auth,'/models/general/validate');
  assert.deepEqual(res.json(),{profileId:'general',configuration:'valid',listing:'not_tested',generation:'not_tested'});
  res = await post(app,auth,'/models/general/list',{turnId:randomUUID()});
  assert.equal(res.json().listing,'succeeded');
  assert.deepEqual(res.json().models,['test-text']);
  res = await post(app,auth,'/models/general/test',{turnId:randomUUID(),operation:'text'});
  assert.equal(res.json().generation,'succeeded');
  assert.ok(!(await get(app,auth,'/models')).body.includes('credentialRef'));
  const converted = importLegacySettings({voiceModel:[{id:'voice',label:'Legacy',model:'old',voiceId:'legacy-voice',models:['old']}],voiceModelActive:'voice'},
    (kind, entry)=>({...entry,kind,provider:'mock',capabilities:['tts']}));
  assert.equal(converted.defaults.voice,'voice');
  assert.equal(converted.profiles[0].voiceId,'legacy-voice');
});

test('bound disabled or missing models never fall back and unsupported configuration is explicit', async t => {
  const app = setup(t,{modelConfig:{...config,profiles:config.profiles.map(p=>p.id==='forum'?{...p,enabled:false, model:'disabled'}:p),
    bindings:{'forum-generate':'forum','forum-reply':'missing'}}});
  const auth = await headers(app);
  assert.equal(code(await post(app,auth,'/text',fixture(1))),'model_disabled');
  assert.equal(code(await post(app,auth,'/text',fixture(2))),'model_not_configured');
  const missing=setup(t,{modelConfig:{profiles:[],defaults:{}}});
  assert.equal(code(await post(missing,await headers(missing),'/text',fixture())),'model_not_configured');
  const narrow=setup(t,{modelConfig:{profiles:[{...textProfile,parameters:[],maxInput:400,maxOutput:100,contextWindow:480}],defaults:{text:'general'}}});
  const key=await headers(narrow);
  assert.equal(code(await post(narrow,key,'/text',fixture(0,{parameters:{temperature:0}}))),'parameter_unsupported');
  const large=fixture();
  large.input.current.text='雪'.repeat(200);
  assert.equal(code(await post(narrow,key,'/text',large)),'context_budget_exceeded');
  assert.equal(code(await post(narrow,key,'/text',fixture(0,{parameters:{temperature:null}}))),'invalid_request');
});

test('mock validates media limits and preserves role Voice ID priority', async t => {
  let seen;
  class Inspect extends MockProvider { call(input){seen=input;return super.call(input);} }
  const app=setup(t,{providers:{mock:new Inspect()}});
  const key=await headers(app);
  let result=await post(app,key,'/voice/speech',{scene:'voice-speech',turnId:randomUUID(),roleVoiceId:'character-voice',text:'测试'});
  assert.equal(result.statusCode,200);
  assert.equal(seen.voiceId,'character-voice');
  assert.equal(result.json().media.mime,'audio/wav');
  result=await post(app,key,'/voice/speech',{scene:'voice-speech',turnId:randomUUID(),text:'测试'});
  assert.equal(seen.voiceId,'default-voice');
  assert.equal((await post(app,key,'/images',{scene:'image-generation',turnId:randomUUID(),text:'蓝圆'})).json().media.mime,'image/png');
  const audio={scene:'voice-transcription',turnId:randomUUID(),mime:'audio/wav',audio:'AAAA'};
  assert.equal((await post(app,key,'/voice/transcriptions',audio)).json().text,'模拟转写');
  result=await post(app,key,'/voice/transcriptions',{...audio,turnId:randomUUID(),audio:Buffer.alloc(MAX_MEDIA_BYTES+1).toString('base64')});
  assert.equal(result.statusCode,413);
  assert.equal(code(result),'media_too_large');
  assert.equal(code(await post(app,key,'/voice/transcriptions',{...audio,audio:'bad!'})),'invalid_media');
  assert.equal(code(await post(app,key,'/voice/transcriptions',{...audio,audio:'A'.repeat(3*1024*1024)})),'request_too_large');
});

test('structured errors, 429/502, authorization and repeat prevention leave no request bodies in details',async t=>{
  class Fault extends MockProvider {
    count=0;
    async call(input){
      this.count++;
      if(input.scene==='forum-generate')return {text:'invalid synthetics'};
      if(input.scene==='forum-reply')throw new GatewayError(429,'provider_rate_limited');
      throw new Error('private-looking string never returned');
    }
  }
  const fault=new Fault();
  const app=setup(t,{providers:{mock:fault}});
  const key=await headers(app);
  assert.equal(code(await post(app,{...key,host:'evil.invalid'},'/text',fixture())),'local_access_required');
  assert.equal(code(await post(app,{...key,origin:'https://evil.invalid'},'/text',fixture())),'origin_forbidden');
  assert.equal(code(await post(app,{...key,cookie:''},'/text',fixture())),'session_required');
  assert.equal(code(await post(app,{...key,'x-snow-csrf':'fake'},'/text',fixture())),'csrf_invalid');
  assert.equal(code(await post(app,{...key,'Tailscale-User-Login':'fake'},'/text',fixture())),'local_access_required');
  assert.equal(fault.count,0);
  const first=fixture();
  const failed=await post(app,key,'/text',first);
  assert.equal(failed.statusCode,502);
  assert.ok(!failed.body.includes('private-looking'));
  assert.equal(code(await post(app,key,'/text/stream',first)),'duplicate_turn');
  assert.equal((await post(app,key,'/text',fixture(2))).statusCode,429);
  assert.equal(code(await post(app,key,'/text',fixture(1))),'invalid_structured_output');
  const other=await headers(app);
  const detailUrl='/requests/'+failed.headers['x-request-id'];
  assert.equal((await get(app,other,detailUrl)).statusCode,404);
  const detail=await get(app,key,detailUrl);
  assert.equal(detail.json().error,'provider_failed');
  assert.equal(detail.json().calls,1);
  assert.equal(fault.count,3);
});

test('SSE speaks UTF-8, uses one terminal event and enforces total/first and idle timers',async t=>{
  const app=setup(t);
  const key=await headers(app);
  const result=await post(app,key,'/text/stream',fixture());
  assert.equal(result.statusCode,200);
  assert.match(result.headers['content-type'],/^text\/event-stream/);
  assert.match(result.body,/雪/);
  assert.match(result.body,/event: usage[\s\S]+"actual":null/);
  assert.equal([...result.body.matchAll(/event: (done|error)/g)].length,1);

  class Timeout extends MockProvider {
    async call(input) { await delay(300,undefined,{signal:input.signal}); return {text:'late'}; }
    async *stream(input) { yield {delta:'先'}; await delay(300,undefined,{signal:input.signal}); }
  }
  const limited=setup(t,{providers:{mock:new Timeout()},timeouts:{first:80,idle:35,total:150}});
  const auth=await headers(limited);
  const idle=await post(limited,auth,'/text/stream',fixture());
  assert.match(idle.body,/event: delta/);
  assert.match(idle.body,/provider_timeout/);
  assert.doesNotMatch(idle.body,/event: done/);
  const noFirst=await post(limited,auth,'/text',fixture());
  assert.equal(noFirst.statusCode,504);

  class Incomplete extends MockProvider { async *stream() { yield {delta:'半'}; } }
  const broken=setup(t,{providers:{mock:new Incomplete()}});
  const response=await post(broken,await headers(broken),'/text/stream',fixture());
  assert.match(response.body,/provider_stream_incomplete/);
  assert.doesNotMatch(response.body,/event: done/);

  class SlowDrip extends MockProvider {
    async *stream(input) {
      for(let i=0;i<10;i++){yield {delta:'雪'};await delay(15,undefined,{signal:input.signal});}
      yield {done:true};
    }
  }
  const total=setup(t,{providers:{mock:new SlowDrip()},timeouts:{first:100,idle:100,total:60}});
  const capped=await post(total,await headers(total),'/text/stream',fixture());
  assert.match(capped.body,/provider_timeout/);
  assert.doesNotMatch(capped.body,/event: done/);
});

test('concurrency rejects extra requests without calling or reserving their turn IDs',async t=>{
  let reserved;
  let released;
  const active=new Promise(resolve=>{reserved=resolve;});
  const blocked=new Promise(resolve=>{released=resolve;});
  class Hold extends MockProvider {
    async call(input) { reserved(); await blocked; return super.call(input); }
  }
  const app=setup(t,{providers:{mock:new Hold()},concurrency:1});
  const auth=await headers(app);
  const first=post(app,auth,'/text',fixture());
  await active;
  const waiting=fixture();
  try { assert.equal(code(await post(app,auth,'/text',waiting)),'gateway_busy'); }
  finally { released(); }
  assert.equal((await first).statusCode,200);
  assert.equal((await post(app,auth,'/text',waiting)).statusCode,200);
});
