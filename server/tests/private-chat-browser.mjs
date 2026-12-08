import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { buildGateway } from '../dist/app.js';
import { MockProvider } from '../dist/providers.js';
import { GatewayError } from '../dist/contracts.js';
import {sceneFixtures} from './app-browser-fixtures.mjs';

const require=createRequire(import.meta.url);
const bootstrap='synthetic_private_chat_end_to_end_token';
const key='xiaoshouji-demo-v1';

async function freePort(){
  const probe=createServer();
  await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));
  const {port}=probe.address();
  await new Promise(resolve=>probe.close(resolve));
  return port;
}

test('browser text apps use the active Gateway configuration and preserve their local writes', {timeout:40000}, async t=>{
  const {chromium}=require(process.env.SNOW_PLAYWRIGHT_MODULE||'playwright');
  const port=await freePort(), gatewayPort=await freePort();
  const origin='http://127.0.0.1:'+port;
  const seen=[];
  const requests=[];
  const firstApi='https://first.invalid/v1';
  const secondApi='https://second.invalid/v2';
  let failForum=false;
  class Fixture extends MockProvider {
    async *stream(input){
      if(input.scene==='model-test'){yield* super.stream(input);return;}
      seen.push(input);
      const text=input.messages.at(-1).content;
      if(text==='限流')throw new GatewayError(429,'provider_rate_limited');
      if(text==='结构错误'){yield {delta:'{"reply":42}'};yield {done:true};return;}
      if(text==='断流'){yield {delta:'{"reply":"partial'};return;}
      if(text.startsWith('等待'))await delay(10000,undefined,{signal:input.signal});
      yield* super.stream(input);
    }
  }
  const app=buildGateway({origin:'http://127.0.0.1:'+gatewayPort,bridgeOrigin:origin,bootstrap,allowReal:true,
    upstreams:[firstApi,secondApi],
    textTransport:async (url, request)=>{
      const {model,messages,stream}=JSON.parse(Buffer.from(request.body).toString());
      requests.push({url:url.href,key:request.headers.Authorization,model,stream:Boolean(stream)});
      if(stream){
        const content=JSON.stringify({reply:'Browser reply '+model,reaction:''});
        return new Response('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\ndata: [DONE]\n\n',
          {headers:{'content-type':'text/event-stream'}});
      }
      const text=messages.at(-1).content;
      const fixtureText={
        'Write a desktop note.':'Desktop note',
        'Write a note about the supplied garden record.':'Garden note',
        '合成玩具对话':'Toys reply',
        '合成共读问题':'Book reply',
        '合成通话原文':'Call reply'
      }[text];
      if(fixtureText)return Response.json({choices:[{message:{content:fixtureText+' '+model}}]});
      const fixtureData={
        'Generate fictional delivery shops.':[{name:'Shop '+model,category:'Fixture',description:'Synthetic shop',
          menu:[{name:'Noodles',description:'Synthetic meal',price:12}]}],
        'Generate fictional phone content.':{notes:[{title:'Phone '+model,text:'Synthetic note'}]},
        'Recommend fictional shopping items.':[{title:'Item '+model,description:'Synthetic product',price:12,category:'家居'}]
      }[text];
      if(fixtureData)return Response.json({choices:[{message:{content:JSON.stringify(fixtureData)}}]});
      if(failForum)return Response.json({error:{type:'openai_error',status_code:521,message:'hidden diagnostic'}},{status:502});
      if(messages.at(-1).content==='Synthetic forum reply source'){
        return Response.json({choices:[{message:{content:'Forum reply '+model}}]});
      }
      const fields=JSON.parse(messages.find(message=>message.content.startsWith('Application context\n')).content.split('\n')[1]);
      const posts=Array.from({length:Number(fields.postCount)},(_,index)=>({name:'Fixture '+index,handle:'fixture_'+index,
        bio:'Synthetic bio',text:'Forum post '+model,comments:index?[]:Array(Number(fields.replyCount)).fill('Fixture comment')}));
      return Response.json({choices:[{message:{content:JSON.stringify(posts)}}]});
    },modelConfig:{
    profiles:[{id:'local-mock',kind:'text',provider:'mock',model:'fixture',capabilities:['models','text','stream'],
      parameters:['temperature','topP']}],defaults:{text:'local-mock'}
  },providers:{mock:new Fixture()}});
  await app.listen({host:'127.0.0.1',port:gatewayPort});
  t.after(()=>app.close());
  const child=spawn(process.execPath,[fileURLToPath(new URL('../../nellie-music.cjs',import.meta.url))],{
    env:{...process.env,NELLIE_MUSIC_PORT:String(port),SNOW_AI_PORT:String(gatewayPort),NELLIE_MUSIC_TAILNET_ORIGIN:'',
      NELLIE_MUSIC_TAILNET_LOGIN:''},stdio:['ignore','pipe','pipe'],windowsHide:true});
  t.after(async()=>{if(child.exitCode===null){const exit=once(child,'exit');child.kill();await exit;}});
  await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>assert.fail('bridge startup failed'))]);
  const browser=await chromium.launch(process.env.SNOW_CHROMIUM?{executablePath:process.env.SNOW_CHROMIUM}:{});
  t.after(()=>browser.close());
  const context=await browser.newContext();
  await context.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
  const page=await context.newPage();
  await page.route(origin+'/',async route=>{
    const response=await route.fetch();
    const html=await response.text();
    const marker=/\r?\nrender\(\);\r?\ncompleteDeliveries\(\);/;
    assert.match(html,marker);
    await route.fulfill({response,body:html.replace(marker,matched=>'\n'+sceneFixtures+matched)});
  });
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const seed={roles:[{id:'alpha',name:'合成甲',bs:'甲的背景'},{id:'beta',name:'合成乙'}],
    messages:[{role:'beta',author:'user',text:'乙角色专用'},{role:'alpha',author:'user',text:'旧消息'}],posts:[],
    desktopNotes:[{roleId:'alpha',author:'合成甲',text:'今日已有留言',createdAt:Date.now()}],
    user:{name:'合成用户',persona:'合成用户设定'},settings:{systemLanguage:'zh-CN',chatMock:true,
      textModel:[{id:'browser',model:'fixture',gatewayProfile:'local-mock',gatewayProvider:'mock',api:''}],textModelActive:'browser',
      language:'日本語',history:1,temperature:0,topP:0,tokens:300,maxReplies:2}};
  await page.goto(origin+'/?maintenance=1');
  await page.evaluate(({key,seed})=>localStorage.setItem(key,JSON.stringify(seed)),{key,seed});
  await page.goto(origin);
  const connect=()=>page.evaluate(token=>SnowPhoneGateway.connect(token),bootstrap);
  const enter=async(role='alpha')=>{
    await page.locator('#dock [data-go=messages]').click();
    await page.locator('[data-go=chat][data-role='+role+']').click();
  };
  const send=async(text)=>{
    const input=page.locator('#chatForm textarea[name=message]');
    await input.fill(text);
    await page.locator('#chatForm .chat-send[type=submit]').click();
  };
  const saved=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)).messages,key);
  await connect();
  await page.locator('#dock [data-go=settings]').click();
  await page.locator('[data-go=textModel]').click();
  await page.locator('[data-model-edit=browser]').click();
  await page.getByText('连接测试',{exact:true}).click();
  for(const [action,status] of [['gatewayValidate','配置检查通过'],['gatewayList','模型列表成功'],
    ['gatewayTest','生成成功'],['gatewayStream','流式生成成功']]){
    await page.locator('[data-action='+action+']').click();
    await page.locator('#modelStatus').getByText(new RegExp(status)).waitFor();
  }
  await page.locator('#modelForm input[name=label]').fill('本机合成绑定');
  await page.locator('#modelForm button[type=submit]').click();
  await page.getByText('本机合成绑定').waitFor();
  await page.goto(origin);
  await connect();
  await enter();
  await send('第一轮');
  await page.locator('[data-chat-mock]').nth(1).waitFor();
  assert.equal(seen[0].parameters.temperature,0);
  assert.equal(seen[0].parameters.top_p,0);
  assert.equal(seen[0].parameters.max_tokens,300);
  assert.equal(seen[0].messages.filter(m=>m.content==='第一轮').length,1);
  assert.doesNotMatch(JSON.stringify(seen[0].messages),/乙角色专用/);
  assert.match(JSON.stringify(seen[0].messages),/合成用户设定/);
  assert.ok(seen[0].messages.some(message=>message.content.includes('"responseLanguage":"ja"')));
  assert.doesNotMatch(seen[0].messages[0].content,/\p{Script=Han}/u);
  const first=(await saved()).find(m=>m.author==='char');
  await page.getByRole('button',{name:'请求详情'}).click();
  await page.locator('dialog pre').getByText(/supplier|estimate/).waitFor();
  await page.locator('dialog button').click();
  await send('第二轮');
  await page.locator('[data-chat-mock]').nth(3).waitFor();
  assert.ok(seen[1].messages.some(m=>m.content==='第一轮'));
  assert.ok(!seen[1].messages.some(m=>m.content==='旧消息'));
  await page.locator('[data-bubble]').filter({hasText:'模拟回复，雪。'}).last().click();
  await page.locator('[data-message=regen]').click();
  await page.waitForFunction(({key,first})=>JSON.parse(localStorage.getItem(key)).messages
    .filter(m=>m.author==='char').some(m=>m.turnId!==first.turnId&&m.attemptId)&&
    !document.querySelector('[data-chat-pending]'),{key,first});
  assert.equal((await saved()).filter(m=>m.text==='第二轮').length,1);
  assert.equal((await saved()).filter(m=>m.author==='char').length,4);
  for(const [message,error] of [['限流','provider_rate_limited'],['结构错误','invalid_structured_output'],['断流','provider_stream_incomplete']]){
    await send(message);
    await page.getByText(new RegExp(error)).waitFor();
    assert.equal((await saved()).filter(m=>m.author==='char').length,4);
  }
  await send('等待取消');
  await page.waitForFunction(()=>document.querySelector('[data-chat-pending]'));
  await page.evaluate(()=>{
    const form=document.querySelector('#chatForm');
    form.elements.message.value='重复发送';
    form.requestSubmit();
  });
  await page.locator('#chatForm [data-action=cancelChat]').click();
  await page.getByText('已取消回复。').waitFor();
  assert.equal((await saved()).filter(m=>m.author==='char').length,4);
  assert.ok(!(await saved()).some(m=>m.text==='重复发送'));
  await send('等待删除');
  await page.locator('[data-bubble]').filter({hasText:'等待删除'}).click();
  page.once('dialog',dialog=>dialog.accept());
  await page.locator('[data-message=delete]').click();
  await page.getByText('已取消回复。').waitFor();
  assert.ok(!(await saved()).some(m=>m.text==='等待删除'));
  await send('等待切换');
  await page.locator('.chat-header [data-action=back]').click();
  await page.locator('[data-go=chat][data-role=beta]').click();
  assert.equal((await saved()).filter(m=>m.author==='char').length,4);
  await page.goto(origin+'/?maintenance=1');
  await page.evaluate(key=>{
    const state=JSON.parse(localStorage.getItem(key));
    state.settings.systemLanguage='en';
    localStorage.setItem(key,JSON.stringify(state));
  },key);
  await page.goto(origin);
  await connect();
  await enter();
  await send('第三轮');
  await page.locator('[data-chat-mock]').nth(5).waitFor();
  assert.equal(seen.at(-1).messages[0].content,seen[0].messages[0].content);
  assert.ok(seen.at(-1).messages.some(message=>message.content.includes('"responseLanguage":"ja"')));
  await page.reload();
  await enter();
  await page.locator('[data-chat-mock]').nth(5).waitFor();
  const bubble=page.locator('[data-bubble]').filter({hasText:'这是第二个气泡。'}).last();
  await bubble.click();
  await page.locator('[data-message=memory]').click();
  assert.equal((await saved()).at(-1).remembered,true);
  await bubble.click();
  await page.locator('[data-message=edit]').click();
  await page.locator('dialog textarea').fill('编辑后的气泡');
  await page.locator('[data-message=commit]').click();
  assert.equal((await saved()).at(-1).text,'编辑后的气泡');
  await page.locator('[data-bubble]').filter({hasText:'编辑后的气泡'}).click();
  await page.locator('[data-message=reactions]').click();
  await page.locator('[data-reaction]').first().click();
  assert.ok((await saved()).at(-1).reaction);

  // Use the real settings form and allow only an injected local transport.
  await connect();
  let acceptTextRequests=true;
  page.on('dialog', dialog=>acceptTextRequests?dialog.accept():dialog.dismiss());
  const settings = async () => {
    await page.evaluate(()=>globalThis.go('home'));
    await page.locator('#dock [data-go=settings]').click();
    await page.locator('[data-go=textModel]').click();
  };
  await settings();
  await page.getByText('高级设置',{exact:true}).click();
  await page.locator('[data-setting=chatMock]').uncheck();
  for(const [label,api,apiKey,model] of [
    ['Synthetic A',firstApi,'synthetic-a','model-a'],
    ['Synthetic B',secondApi,'synthetic-b','model-b']
  ]){
    await page.locator('[data-action=newKey]').click();
    const form=page.locator('#modelForm');
    for(const [field,value] of Object.entries({label,api,secret:apiKey,model})){
      await form.locator('input[name='+field+']').fill(value);
    }
    await form.locator('button[type=submit]').click();
    await page.getByRole('radio',{name:label}).waitFor();
  }
  const select = async label => {
    await page.getByRole('radio',{name:label}).check();
    assert.ok(await page.getByRole('radio',{name:label}).isChecked());
  };
  await select('Synthetic A');
  await page.evaluate(()=>globalThis.go('home'));
  await enter();
  await send('Synthetic private request A');
  await page.getByText('Browser reply model-a',{exact:true}).waitFor()
    .catch(async error=>{throw new Error((await page.locator('#view').innerText())+'\n'+error.message);});
  await page.evaluate(()=>globalThis.go('X 论坛'));
  await page.getByText('Forum post model-a',{exact:true}).first().waitFor();

  await settings();
  await select('Synthetic B');
  await page.evaluate(()=>globalThis.go('home'));
  await enter();
  await send('Synthetic private request B');
  await page.getByText('Browser reply model-b',{exact:true}).waitFor();
  await page.evaluate(()=>globalThis.go('X 论坛'));
  await page.locator('[data-forum=refresh]').click();
  await page.getByText('Forum post model-b',{exact:true}).first().waitFor();

  failForum=true;
  await page.locator('[data-forum=refresh]').click();
  await page.locator('.forum-status').getByText(/HTTP 502.*status_code=521.*openai_error/).waitFor();
  failForum=false;
  await page.getByText('Forum post model-b',{exact:true}).first().click();
  await page.locator('#forumCompose textarea[name=text]').fill('Synthetic forum reply source');
  await page.locator('#forumCompose button.primary').click();
  await page.getByText('Forum reply model-b',{exact:true}).waitFor();
  assert.deepEqual(requests,[
    {url:firstApi+'/chat/completions',key:'Bearer synthetic-a',model:'model-a',stream:true},
    {url:firstApi+'/chat/completions',key:'Bearer synthetic-a',model:'model-a',stream:false},
    {url:secondApi+'/chat/completions',key:'Bearer synthetic-b',model:'model-b',stream:true},
    {url:secondApi+'/chat/completions',key:'Bearer synthetic-b',model:'model-b',stream:false},
    {url:secondApi+'/chat/completions',key:'Bearer synthetic-b',model:'model-b',stream:false},
    {url:secondApi+'/chat/completions',key:'Bearer synthetic-b',model:'model-b',stream:false}
  ]);
  const persisted=await page.evaluate(key=>localStorage.getItem(key),key);
  assert.doesNotMatch(persisted,/synthetic-[ab]/);
  assert.match(persisted,/"gatewayProfile":"local-mock"/);

  const activeId=label=>page.getByRole('radio',{name:label}).getAttribute('value');
  await settings();
  const firstId=await activeId('Synthetic A'), secondId=await activeId('Synthetic B');
  const expectedRequest=(model,api,apiKey)=>({url:api+'/chat/completions',key:'Bearer '+apiKey,model,stream:false});
  const expected=[];
  for(const [label,api,apiKey,model] of [
    ['Synthetic A',firstApi,'synthetic-a','model-a'],
    ['Synthetic B',secondApi,'synthetic-b','model-b']
  ]){
    await select(label);
    const results=await page.evaluate(()=>globalThis.sceneFixtures.runApps());
    assert.deepEqual(results,['Desktop note','Garden note','Shop','Phone','Item','Toys reply'].map(value=>value+' '+model));
    for(let count=0;count<6;count++)expected.push(expectedRequest(model,api,apiKey));
    await page.evaluate(()=>globalThis.sceneFixtures.openBook());
    await page.locator('#bookChat [name=question]').fill('合成共读问题');
    await page.locator('#bookChat button[type=submit]').click();
    await page.getByText('Book reply '+model,{exact:true}).waitFor();
    await page.waitForFunction(answer=>globalThis.sceneFixtures.bookSaved(answer),'Book reply '+model);
    expected.push(expectedRequest(model,api,apiKey));
    await page.evaluate(()=>globalThis.sceneFixtures.closeBook());
  }

  const voiceCalls=[];
  const tinyWav=Buffer.concat([Buffer.from('524946462600000057415645666d74201000000001000100401f0000803e0000020010006461746102000000','hex'),Buffer.alloc(2)]);
  await page.route(origin+'/fixture-voice/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    voiceCalls.push([path,route.request().headers()['xi-api-key']]);
    if(path.endsWith('/speech-to-text'))return route.fulfill({json:{text:'合成通话原文'}});
    return route.fulfill({body:tinyWav,contentType:'audio/wav'});
  });
  await page.evaluate(()=>globalThis.sceneFixtures.openCall());
  const talk=page.locator('dialog [data-talk]');
  for(const [id,model,api,apiKey] of [
    [secondId,'model-b',secondApi,'synthetic-b'],[firstId,'model-a',firstApi,'synthetic-a']
  ]){
    await page.getByRole('button',{name:'Speak',exact:true}).waitFor();
    await page.evaluate(target=>globalThis.sceneFixtures.selectText(target),id);
    await talk.click();
    await page.getByRole('button',{name:'Send recording',exact:true}).waitFor();
    await talk.click();
    await page.locator('[data-transcript]').getByText('Call reply '+model).waitFor();
    expected.push(expectedRequest(model,api,apiKey));
  }
  await page.getByRole('button',{name:'Speak',exact:true}).waitFor();
  await page.locator('dialog [data-end]').click();
  assert.deepEqual(requests.slice(6),expected);
  assert.deepEqual(voiceCalls,[
    ['/fixture-voice/speech-to-text','synthetic-speech-key'],['/fixture-voice/text-to-speech/test-voice','synthetic-speech-key'],
    ['/fixture-voice/speech-to-text','synthetic-speech-key'],['/fixture-voice/text-to-speech/test-voice','synthetic-speech-key']
  ]);
  const acceptedCount=requests.length;
  acceptTextRequests=false;
  await page.evaluate(()=>globalThis.sceneFixtures.requestDesktopNote());
  assert.equal(requests.length,acceptedCount);

  acceptTextRequests=true;
  await page.reload();
  await enter();
  await send('Synthetic request after reload');
  await page.getByText('Browser reply model-a',{exact:true}).last().waitFor();
  await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).messages
    .filter(message=>message.text==='Browser reply model-a').length===2,key);
  assert.deepEqual(requests.at(-1),{...expectedRequest('model-a',firstApi,'synthetic-a'),stream:true});
  assert.doesNotMatch(await page.evaluate(key=>localStorage.getItem(key),key),/synthetic-[ab]/);
  assert.equal(await page.evaluate(({id,api})=>SnowPhoneGateway.textKeys.get(id,api),
    {id:firstId,api:secondApi}),undefined);

  const brokenConnection=route=>route.abort('failed');
  await page.route(origin+'/api/v1/ai/text',brokenConnection);
  const statuses=await page.evaluate(()=>globalThis.sceneFixtures.connectionStatuses());
  assert.ok(statuses.every(status=>status.includes('Could not reach the local Gateway')),JSON.stringify(statuses));
  await page.unroute(origin+'/api/v1/ai/text',brokenConnection);

  const missingClient=route=>route.abort('failed');
  await page.route(origin+'/ai/gateway-client.js',missingClient);
  await page.reload();
  await page.evaluate(()=>globalThis.sceneFixtures.openBook());
  await page.locator('#bookChat [name=question]').fill('Synthetic offline reading question');
  await page.locator('#bookChat button[type=submit]').click();
  await page.locator('#bookChat [role=status]').getByText(/The Gateway client did not load/).waitFor();
  assert.deepEqual(errors,[]);
});
