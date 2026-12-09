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
  process.env.NELLIE_MUSIC_PORT=String(port);
  const origin='http://127.0.0.1:'+port;
  const bootstrap='synthetic_voice_browser_token_123456';
  const repository=new ConfigRepository(':memory:');
  const llmBase='https://language.example.test/v1/';
  repository.approve(llmBase,0);
  const language=repository.save({label:'Synthetic language',model:'text-model',base:llmBase,key:'synthetic-language-key',
    protocol:'openai-compatible',parameters:{}},1);
  repository.activate(language,2);
  const speech=[];
  const app=createCore({port,bootstrap,repository,approveAddress:async url=>{
    assert.equal(url.hostname,'voice.example.test');
  },transport:async(url,request)=>{
    assert.equal(request.headers['xi-api-key'],'synthetic-voice-key');
    if(url.pathname.endsWith('/models'))return Response.json([{model_id:'fixture-tts',can_do_text_to_speech:true}]);
    if(url.pathname.endsWith('/voices'))return Response.json({voices:[{voice_id:'fixture-voice',name:'Fixture voice'}]});
    speech.push({path:url.pathname,body:JSON.parse(Buffer.from(request.body))});
    return new Response(Uint8Array.of(255,251,144,100),{headers:{'Content-Type':'audio/mpeg'}});
  }});
  await app.listen({host:'127.0.0.1',port});
  t.after(()=>{app.server.closeAllConnections();return app.close();});
  const sessionUrl='/api/v1/b2/settings-session';
  const headers={host:new URL(origin).host,origin,'x-nellie-settings':'1',
    'sec-fetch-site':'same-origin','sec-fetch-mode':'same-origin','sec-fetch-dest':'empty'};
  for(const invalid of [{origin:'https://outside.example.test'},{'sec-fetch-site':'cross-site'},{'sec-fetch-mode':'navigate'},
    {'x-nellie-settings':'0'},{'x-forwarded-host':'outside.example.test'}]){
    const response=await app.inject({method:'POST',url:sessionUrl,headers:{...headers,...invalid}});
    assert.equal(response.statusCode,403);
    assert.equal(response.headers['set-cookie'],undefined);
  }
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:440,height:860},deviceScaleFactor:1,acceptDownloads:true});
  context.setDefaultTimeout(5000);
  await context.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
  const page=await context.newPage();
  const artifacts=process.env.NELLIE_VOICE_SHOTS;
  if(artifacts)mkdirSync(artifacts,{recursive:true});
  async function shot(name,target=page){if(artifacts)await target.screenshot({path:join(artifacts,name+'.png'),animations:'disabled'});}
  async function settings(target,name){
    await target.locator('#dock [data-go=settings]').click();
    await target.locator('[data-go='+name+']').click();
  }
  let useLegacyTemplate=false;
  await page.route(origin+'/',async route=>{
    const response=await route.fetch();
    const html=useLegacyTemplate?readFileSync(process.env.NELLIE_TEXT_UI_BASELINE,'utf8'):await response.text();
    const marker=/\r?\nrender\(\);\r?\ncompleteDeliveries\(\);/;
    assert.match(html,marker);
    await route.fulfill({response,body:html.replace(marker,matched=>`
      const audioFixture={role:'demo',text:'原始语音文字'};
      globalThis.voiceFixture={
        async play(){return (await voiceBlob(audioFixture)).type;},
        async download(){downloadBlob(await voiceBlob(audioFixture),'synthetic.mp3');}
      };
    `+matched)});
  });
  await page.goto(origin+'/model-settings/');
  await page.getByText(/当前激活 .* Synthetic language/).waitFor();
  if(artifacts&&process.env.NELLIE_TEXT_UI_BASELINE){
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
  await page.locator('.model-add[data-action=newKey]').waitFor({timeout:5000});
  assert.equal((await context.cookies()).some(cookie=>cookie.name==='nellie_b2_session'),false);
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
  page.once('dialog',dialog=>dialog.accept());
  await remove.click();
  await card.waitFor({state:'detached'});
  assert.equal(repository.voice.read().active.tts,null);
  assert.equal(repository.snapshot().id,language);
});
