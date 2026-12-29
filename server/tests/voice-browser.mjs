import {probePhone} from '../../tests/phone-fixture.cjs';
import {oncePhoneDialog} from '../../tests/phone-dialogs.cjs';
import {createServer} from 'node:net';
import assert from 'node:assert/strict';
import {readFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';

test('voice settings match the text template and cached MP3 is reused for download', {timeout:25000}, async t=>{
  const socket=createServer();
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
  const {port}=socket.address();
  await new Promise(resolve=>socket.close(resolve));
  process.env.SNOW_PHONE_MUSIC_PORT=String(port);
  const origin='http://127.0.0.1:'+port;
  const bootstrap='synthetic_voice_browser_token_123456';
  const repository=new ConfigRepository(':memory:');
  const llmBase='https://language.example.test/v1/';
  repository.approve(llmBase,0);
  const language=repository.save({label:'Synthetic language',model:'text-model',base:llmBase,key:'synthetic-language-key',
    protocol:'openai-compatible',parameters:{}},1);
  repository.activate(language,2);
  let rejectCatalog=true;
  const speech=[],chatRequests=[],recordings=[];
  const app=createCore({port,bootstrap,repository,approveAddress:async url=>{
    assert.equal(url.hostname,'voice.example.test');
  },transport:async(url,request)=>{
    if(url.hostname==='language.example.test'){
      const body=JSON.parse(Buffer.from(request.body));
      if(!body.stream)return Response.json({choices:[{message:{content:'合成背景处理'}}]});
      const current=body.messages.at(-1).content;
      chatRequests.push(current);
      const event=JSON.stringify({choices:[{delta:{content:'{"reply":"合成私聊回复"}'}}]});
      return new Response('data: '+event+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
    }
    if(url.hostname==='127.0.0.1'){
      if(url.pathname==='/v1/models')return Response.json({data:[{id:'qwen3-asr-1.7b'}]});
      assert.equal(url.pathname,'/v1/audio/transcriptions');
      const form=await new Response(Buffer.from(request.body),{headers:{'Content-Type':request.headers['Content-Type']}}).formData();
      recordings.push(Buffer.from(await form.get('file').arrayBuffer()).toString('base64'));
      return Response.json({text:'本地合成测试'});
    }
    assert.equal(request.headers['xi-api-key'],'synthetic-voice-key');
    if(rejectCatalog&&url.pathname.endsWith('/models'))return Response.json({error:{
      code:'invalid_request_error',param:'model_id',message:'PRIVATE synthetic-voice-key'}},{status:400});
    if(url.pathname.endsWith('/models'))return Response.json([{model_id:'fixture-tts',can_do_text_to_speech:true}]);
    if(url.pathname.endsWith('/voices'))return Response.json({voices:[{voice_id:'fixture-voice',name:'Fixture voice'}]});
    speech.push({path:url.pathname,body:JSON.parse(Buffer.from(request.body))});
    return new Response(Uint8Array.of(255,251,144,100),{headers:{'Content-Type':'audio/mpeg'}});
  }});
  await app.listen({host:'127.0.0.1',port});
  t.after(()=>{app.server.closeAllConnections();return app.close();});
  const sessionUrl='/api/v1/b2/settings-session';
  const headers={host:new URL(origin).host,origin,'x-snow-phone-settings':'1',
    'sec-fetch-site':'same-origin','sec-fetch-mode':'same-origin','sec-fetch-dest':'empty'};
  for(const invalid of [{origin:'https://outside.example.test'},{'sec-fetch-site':'cross-site'},{'sec-fetch-mode':'navigate'},
    {'x-snow-phone-settings':'0'},{'x-forwarded-host':'outside.example.test'}]){
    const response=await app.inject({method:'POST',url:sessionUrl,headers:{...headers,...invalid}});
    assert.equal(response.statusCode,403);
    assert.equal(response.headers['set-cookie'],undefined);
  }
  const browser=await chromium.launch({args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:440,height:860},deviceScaleFactor:1,acceptDownloads:true});
  context.setDefaultTimeout(5000);
  await context.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
  const page=await context.newPage();
  const artifacts=process.env.SNOW_PHONE_VOICE_SHOTS;
  if(artifacts)mkdirSync(artifacts,{recursive:true});
  async function shot(name,target=page){if(artifacts)await target.screenshot({path:join(artifacts,name+'.png'),animations:'disabled'});}
  async function settings(target,name){
    await target.locator('#dock [data-go=settings]').click();
    await target.locator('[data-go='+name+']').click();
  }
  let useLegacyTemplate=false;
  await page.route(origin+'/',async route=>{
    const response=await route.fetch();
    const html=useLegacyTemplate?readFileSync(process.env.SNOW_PHONE_TEXT_UI_BASELINE,'utf8'):await response.text();
    assert.match(html,useLegacyTemplate?/\r?\nrender\(\);\r?\ncompleteDeliveries\(\);/:/<script src="frontend\/start\.js"><\/script>/);
    await route.fulfill({response,body:useLegacyTemplate?html:probePhone(html,`
      const audioFixture={role:'demo',text:'原始语音文字'};
      globalThis.voiceFixture={
        async play(){return (await voiceBlob(audioFixture)).type;},
        async download(){downloadBlob(await voiceBlob(audioFixture),'synthetic.mp3');}
      };
    `)});
  });
  await page.goto(origin+'/model-settings/');
  await page.getByText(/当前激活 .* Synthetic language/).waitFor();
  if(artifacts&&process.env.SNOW_PHONE_TEXT_UI_BASELINE){
    useLegacyTemplate=true;await page.goto(origin);await settings(page,'textModel');
    await page.getByText('Synthetic language',{exact:true}).waitFor();
    await shot('text-before');useLegacyTemplate=false;
  }
  await context.clearCookies();
  await page.goto(origin);await settings(page,'textModel');
  await page.getByText('Synthetic language',{exact:true}).waitFor();
  await shot('text-after');
  await context.clearCookies();
  await page.goto(origin);await settings(page,'imageModel');
  await page.locator('.model-add[data-image-model=new]').waitFor({timeout:5000});
  assert.equal((await context.cookies()).some(cookie=>cookie.name==='snow_phone_b2_session'),true);
  await page.goto(origin);await settings(page,'voiceModel');
  await page.locator('[data-voice-model=new]').click();
  const form=page.locator('#voiceModelForm');
  assert.equal(await form.locator('.model-save button').count(),1);
  await form.getByText('语音参数',{exact:true}).click();
  for(const [key,min,max,initial] of [
    ['stability','0','1','0.5'],['similarity_boost','0','1','0.75']
  ]){
    const slider=form.locator('input[type=range][name='+key+']');
    assert.equal(await slider.getAttribute('min',{timeout:5000}),min);
    assert.equal(await slider.getAttribute('max'),max);
    assert.equal(await slider.inputValue(),initial);
  }
  assert.equal(await form.locator('[name=style],[name=speed],[name=use_speaker_boost]').count(),0);
  await form.getByRole('slider',{name:'稳定性'}).press('End');
  assert.equal(await form.locator('output[for=voice-parameter-stability]').textContent(),'1');
  await shot('voice-new');
  await form.locator('[name=label]').fill('Synthetic voice');
  await form.locator('[name=base]').fill('https://voice.example.test/custom/');
  await form.locator('[name=key]').fill('synthetic-voice-key');
  await form.locator('[data-voice-model=models]').click();
  await form.getByText(/HTTP 400.*models \/ invalid_request_error \/ model_id/).waitFor();
  assert.doesNotMatch(await form.innerText(),/PRIVATE|synthetic-voice-key/);
  rejectCatalog=false;
  await form.locator('[data-voice-model=models]').click();
  await form.locator('#voiceModels option').waitFor({state:'attached'});
  assert.equal(await form.locator('[name=model]').inputValue(),'fixture-tts');
  await form.locator('[data-voice-model=voices]').click();
  await form.locator('#voiceChoices option').waitFor({state:'attached'});
  await form.locator('[type=submit]').click();
  const card=page.locator('[data-model-row]').filter({hasText:'Synthetic voice'});
  await card.locator('[data-voice-model=activate]').click();
  await card.locator('.model-current').waitFor();
  await shot('voice-list');
  await card.locator('[data-voice-model=edit]').click();
  assert.equal(await form.locator('[name=key]').inputValue(),'');
  assert.equal(await form.locator('[name=stability]').inputValue(),'1');
  await shot('voice-edit');
  await form.locator('[data-voice-model=sample]').click();
  await form.locator('audio').waitFor();
  await page.locator('#view [data-action=back]').click();
  await card.waitFor();
  assert.equal(await page.evaluate(()=>globalThis.voiceFixture.play()),'audio/mpeg');
  assert.equal(await page.evaluate(()=>globalThis.voiceFixture.play()),'audio/mpeg');
  const download=page.waitForEvent('download');
  await page.evaluate(()=>globalThis.voiceFixture.download());
  assert.equal((await download).suggestedFilename(),'synthetic.mp3');
  assert.equal(speech.length,2);
  await page.locator('[data-voice-model=new]').click();
  await form.locator('[name=label]').fill('Qwen3-ASR');
  await form.locator('[name=protocol]').selectOption('openai-compatible-stt');
  assert.equal(await form.locator('[name=capability]').inputValue(),'stt');
  await form.locator('[name=base]').fill('http://127.0.0.1:8000/v1');
  await form.locator('[data-voice-model=models]').click();
  await form.locator('#voiceModels option').waitFor({state:'attached'});
  assert.equal(await form.locator('input[type=file]').count(),0);
  const record=form.getByRole('button',{name:'按住录音'});
  await record.hover();
  await page.mouse.down();
  await form.getByText('录音中，松开发送').waitFor();
  await page.waitForTimeout(350);
  await page.mouse.up();
  await form.getByText(/本地合成测试 · \d+ ms/).waitFor();
  await shot('qwen-stt-form');
  await form.locator('[type=submit]').click();
  const qwen=page.locator('[data-model-row]').filter({hasText:'Qwen3-ASR'});
  await qwen.locator('[data-voice-model=activate]').click();
  await qwen.locator('.model-current').waitFor();
  await card.locator('.model-current').waitFor();
  await shot('qwen-stt-active');
  await page.goto(origin);
  await page.locator('#dock [data-go=messages]').click();
  await page.locator('[data-go=chat][data-role]').first().click();
  const chatMic=page.locator('#chatForm [data-stt-record]');
  await chatMic.hover();
  await page.mouse.down();
  await page.locator('#chatForm').getByText('录音中，松开识别').waitFor();
  await page.waitForTimeout(350);
  await page.mouse.up();
  const transcript=page.locator('#chatForm [name=dictation]');
  await transcript.waitFor();
  assert.equal(await transcript.inputValue(),'本地合成测试');
  assert.equal(await page.locator('#thread').getByText('本地合成测试',{exact:true}).count(),0);
  assert.equal(chatRequests.length,0);
  await transcript.fill('确认后的识别结果');
  await page.locator('#chatForm .chat-send[type=submit]').click();
  await page.locator('#thread').getByText('合成私聊回复',{exact:true}).waitFor();
  assert.deepEqual(chatRequests,['确认后的识别结果']);
  assert.equal(await page.locator('#thread').getByText('确认后的识别结果',{exact:true}).count(),0);
  const voiceMessage=page.locator('#thread .recorded-voice button');
  await voiceMessage.waitFor();
  await page.reload();
  await page.locator('#dock [data-go=messages]').click();
  await page.locator('[data-go=chat][data-role]').first().click();
  await voiceMessage.waitFor();
  assert.match(await voiceMessage.textContent(),/\d+″/);
  const original=recordings.at(-1);
  await page.evaluate(()=>{
    const media=globalThis.HTMLMediaElement.prototype;
    const play=media.play;
    media.play=function(){
      if(this.src.startsWith('blob:')){
        globalThis.playedRecording=fetch(this.src).then(response=>response.blob()).then(blob=>new Promise(resolve=>{
          const reader=new globalThis.FileReader();
          reader.onload=()=>resolve(reader.result.split(',')[1]);
          reader.readAsDataURL(blob);
        }));
      }
      return play.call(this);
    };
  });
  await voiceMessage.hover();
  await page.mouse.down();
  const menu=page.locator('dialog.message-dialog[open]');
  await menu.waitFor();
  await page.mouse.up();
  assert.equal(await page.evaluate(()=>Boolean(globalThis.playedRecording)),false);
  await menu.locator('[data-message=close]').click();
  await voiceMessage.click();
  await page.waitForFunction(()=>Boolean(globalThis.playedRecording));
  assert.equal(await page.evaluate(()=>globalThis.playedRecording),original);
  await page.evaluate(()=>{
    let loudSamples=0;
    globalThis.AnalyserNode.prototype.getFloatTimeDomainData=function(samples){
      samples.fill(loudSamples++<5?0.1:0);
    };
    globalThis.go('chat','demo');
    const extra=globalThis.document.querySelector('[data-action=extras]');
    extra.click();
  });
  const beforeCall=recordings.length;
  await page.locator('[data-extra="语音通话"]').click();
  await page.locator('[data-call-start]').click();
  const mic=page.locator('.voice-call [data-talk]');
  await mic.click();
  await page.waitForResponse(response=>response.url().endsWith('/voice/stt')&&response.ok());
  assert.equal(recordings.length,beforeCall+1);
  assert.equal(chatRequests.length,1);
  await mic.click();
  assert.equal(await mic.getAttribute('aria-pressed'),'false');
  await page.locator('.voice-call [data-end]').click();
  assert.equal(recordings.length,beforeCall+1);
  await page.goto(origin);
  await settings(page,'voiceModel');
  assert.equal(speech.at(-1).body.text,'原始语音文字');
  assert.deepEqual(speech.at(-1).body.voice_settings,{stability:1});
  assert.match(speech.at(-1).path,/fixture-voice$/);
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/synthetic-voice-key/);
  await page.reload();await settings(page,'voiceModel');
  await card.locator('.model-current').waitFor();
  const bounds=await card.boundingBox();
  await page.mouse.move(bounds.x+bounds.width-20,bounds.y+bounds.height/2);
  await page.mouse.down();await page.mouse.move(bounds.x+bounds.width-110,bounds.y+bounds.height/2,{steps:5});await page.mouse.up();
  const remove=card.locator('[data-voice-model=delete]');
  await remove.waitFor();
  await oncePhoneDialog(page,dialog=>dialog.accept());
  await remove.click();
  await card.waitFor({state:'detached'});
  assert.equal(repository.voice.read().active.tts,null);
  assert.equal(repository.snapshot().id,language);
});
