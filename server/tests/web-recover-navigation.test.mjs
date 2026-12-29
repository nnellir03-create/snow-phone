import {probePhone} from '../../tests/phone-fixture.cjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {openAccount,origin} from './web-account-fixture.mjs';

async function chat(t){
  const {page,authority:{repo}}=await openAccount(t,{
    roles:[{id:'a',name:'Synthetic',permissions:{}}],messages:[],settings:{systemLanguage:'en'}
  },html=>probePhone(html,`
    globalThis.seedChatImage=()=>{
      const source={id:uuid(),role:'a',author:'char',text:'A ceramic cup',createdAt:Date.now()};
      const photo=document.createElement('canvas').toDataURL();
      state.messages.push(source,{id:uuid(),role:'a',author:'char',kind:'photo',photo,
        imageSourceId:source.id,createdAt:Date.now()});
      // Skip scene selection but keep the actual image request and its abort signal.
      probe.generateMessageImage=(message,signal)=>generateAppImage(message.text,signal,'private-chat-image',
        undefined,{role:message.role,expectedRevision:1});
      render();
    };
    `));
  await page.addInitScript(()=>{
    globalThis.snowTaskSupport=true;
    const send=globalThis.fetch;
    globalThis.fetch=(resource,options={})=>{
      const path=new URL(resource,globalThis.location.href).pathname;
      if(options.method!=='POST'||!['/api/v1/b2/image/generate','/api/v1/b2/voice/stt'].includes(path))
        return send(resource,options);
      const {signal}=options;
      globalThis.pendingMedia={path,signal};
      return new Promise((resolve,reject)=>{
        signal.throwIfAborted();
        signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
      });
    };
    Object.defineProperty(globalThis.navigator,'mediaDevices',{value:{getUserMedia:async()=>({getTracks:()=>[]})}});
    globalThis.MediaRecorder=class {
      static isTypeSupported(){return true;}
      start(){this.state='recording';}
      stop(){
        this.state='inactive';
        this.ondataavailable({data:new Blob([Uint8Array.of(26,69,223,163,1,2,3)],{type:'audio/webm'})});
        this.onstop();
      }
    };
  });
  await page.route('**/api/accounts/tasks',route=>route.fulfill({json:{pending:false}}));
  await page.goto(origin);
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  await page.locator('#chatForm').waitFor();
  const before=repo.watermark();
  async function closeDuringRequest(path,selector){
    await page.waitForFunction(()=>globalThis.pendingMedia);
    assert.deepEqual(await page.evaluate(()=>[globalThis.pendingMedia.path,globalThis.pendingMedia.signal.aborted]),[path,false]);
    await page.locator(selector).tap();
    await page.waitForFunction(()=>globalThis.pendingMedia.signal.aborted);
    assert.deepEqual(repo.watermark(),before);
    return page.evaluate(()=>{
      const {name,message}=globalThis.pendingMedia.signal.reason;
      return {name,message};
    });
  }
  return {page,closeDuringRequest};
}

for(const preview of [false,true])test(preview
  ?'closing a chat photo preview detaches the in-flight manual regeneration'
  :'closing a message menu detaches the in-flight manual image generation',async t=>{
  const {page,closeDuringRequest}=await chat(t);
  await page.evaluate(()=>globalThis.seedChatImage());
  await page.locator(preview?'#thread .chat-photo':'#thread [data-bubble]:not(.chat-photo)').first().tap();
  await page.locator(preview?'[data-preview-regenerate]':'[data-message=image]').tap();
  const reason=await closeDuringRequest('/api/v1/b2/image/generate',preview?'[data-preview-close]':'[data-message=close]');
  assert.equal(reason.message,'page_detached');
});

for(const dismiss of [false,true])test(dismiss
  ?'explicitly dismissing dictation still cancels the active request'
  :'leaving the chat detaches active dictation when the chat form is replaced',async t=>{
  const {page,closeDuringRequest}=await chat(t);
  await page.locator('#chatForm [data-stt-record]').press('Space',{delay:350});
  const reason=await closeDuringRequest('/api/v1/b2/voice/stt',dismiss?'[data-dismiss-dictation]':'.chat-header [data-action=back]');
  if(dismiss){
    assert.deepEqual(reason,await page.evaluate(()=>{
      const controller=new AbortController();
      controller.abort();
      const {name,message}=controller.signal.reason;
      return {name,message};
    }));
    await page.locator('#chatForm .chat-dictation').waitFor({state:'hidden'});
  }else{
    await page.locator('#chatForm').waitFor({state:'detached'});
    assert.equal(reason.message,'page_detached');
  }
});
