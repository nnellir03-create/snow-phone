import assert from 'node:assert/strict';
import test from 'node:test';
import {probePhone} from '../../tests/phone-fixture.cjs';
import {createCore} from '../dist/core/app.js';
import {openAccount,origin} from './web-account-fixture.mjs';

for(const withRole of [true,false])test('role preview and manual playback expose safe rejection details · role header '+withRole,async t=>{
  const voiceBase='https://speech.example.test/v1/',voiceId='role-voice',calls=[];
  const text='A synthetic afternoon.';
  let reject=true;
  const {page,failures}=await openAccount(t,{user:{name:'Synthetic'},roles:[{id:'a',name:'Speaker',permissions:{},voiceId,voiceBase}],
    messages:[],settings:{}},
    html=>probePhone(html,"globalThis.visitVoice=(target,text)=>{if(text)state.messages.push({role:'a',author:'char',text,createdAt:Date.now()});go(target,'a');};"),options=>{
      const repo=options.repository.voice;
      const id=repo.save({base:voiceBase,revision:0,model:'model-test',protocol:'elevenlabs-native',capability:'tts',
        key:'synthetic-credential',label:'Test',parameters:{},voiceId:'other-default'});
      repo.activate(id,1);
      options.chat.transport=async(url,request)=>{
        const {text,...body}=JSON.parse(Buffer.from(request.body));
        calls.push({url:url.href,body,headers:request.headers,text});
        if(reject&&text==='A synthetic afternoon.')return Response.json({detail:{status:'voice_not_allowed',message:'PRIVATE'}},{status:403});
        return new Response(Uint8Array.of(255,251,144,100),{headers:{'Content-Type':'audio/mpeg'}});
      };
      return createCore(options);
    });
  if(!withRole)await page.route('**/api/v1/b2/voice/tts',route=>route.fallback({headers:{
    ...route.request().headers(),'x-sp-bill-role':undefined
  }}));
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.evaluate(()=>globalThis.visitVoice('roleVoice'));
  await page.locator('[data-action=testRoleVoice]').click();
  await page.locator('#audioResult audio').waitFor({state:'attached'});
  await page.evaluate(text=>globalThis.visitVoice('chat',text),text);
  const play=page.locator('#thread [data-play-voice]').first();
  await play.click();
  const dialog=page.locator('dialog[data-phone-question]');
  await dialog.waitFor();
  const reason=await dialog.locator('p').textContent();
  assert.deepEqual(failures.splice(0),[['/api/v1/b2/voice/tts',502]]);
  assert.equal(calls.length,2);
  assert.equal(calls[1].text,text);
  assert.match(calls[0].url,/text-to-speech\/role-voice\?/);
  assert.equal(calls[1].url,calls[0].url);
  assert.deepEqual(calls[1].body,calls[0].body);
  assert.equal(calls[1].headers['xi-api-key'],calls[0].headers['xi-api-key']);
  assert.match(reason,/HTTP 403/);
  assert.match(reason,/voice_not_allowed/);
  assert.doesNotMatch(reason,/PRIVATE|synthetic-credential|role-voice|synthetic afternoon/);
  assert.match(await dialog.locator('[value=accept]').textContent(),/重试|Retry/);
  reject=false;
  await page.evaluate(()=>{globalThis.HTMLMediaElement.prototype.play=async function(){globalThis.played=this.src.startsWith('blob:');};});
  await dialog.locator('[value=accept]').click();
  await page.waitForFunction(()=>globalThis.played);
  assert.equal(calls.length,3);
  await page.evaluate(()=>globalThis.visitVoice('roleVoice'));
  await page.locator('#roleVoiceForm [name=sampleLanguage]').selectOption('en');
  await page.locator('[data-action=testRoleVoice]').click();
  await page.locator('#audioResult audio').waitFor({state:'attached'});
  assert.equal(calls.length,4);
  assert.equal(calls[3].url,calls[0].url);
  assert.match(calls[3].text,/^[a-z ,.?!']+$/i);
  assert.notEqual(calls[3].text,text);
  await page.evaluate(()=>globalThis.visitVoice('tokenBill'));
  const failed=page.locator('[data-bill-entry]').filter({hasText:'HTTP 403'});
  await failed.waitFor();
  assert.match(await failed.innerText(),/voice_not_allowed/);
  if(withRole){
    assert.match(await failed.innerText(),/音色一致|Same voice/i);
    assert.match(await failed.innerText(),/参数一致|Same settings/i);
  }else{
    assert.match(await failed.innerText(),/暂无可对比|No comparable/i);
    assert.doesNotMatch(await failed.innerText(),/音色一致|Same voice|参数一致|Same settings/i);
  }
  assert.doesNotMatch(await failed.innerText(),/PRIVATE|synthetic-credential|role-voice|synthetic afternoon/);
});
