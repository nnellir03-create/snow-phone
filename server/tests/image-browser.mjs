import {probePhone} from '../../tests/phone-fixture.cjs';
import {oncePhoneDialog} from '../../tests/phone-dialogs.cjs';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {join} from 'node:path';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';

const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aaksAAAAASUVORK5CYII=';
const fixtures=`
// Keep the real clock but give the unrelated daily note scheduler its completed entry.
// A competing save during the forum image commit must still trigger the conflict guard.
state.desktopNotes=[{id:uuid(),roleId:state.roles[0].id,createdAt:Date.now(),text:'Synthetic desktop note'}];
globalThis.imageFixtures={
  refreshNote:()=>refreshPlannedDesktopNote(Date.now()),
  async chatMedia(text,voice,image){
    state.settings.replies2=true;
    const char=state.roles[0];
    route.roleId=char.id;
    openPage('chat');
    state.settings.charAutoVoice=voice;
    state.settings.charAutoImage=image;
    const message={role:char.id,author:'user',text,turnId:uuid(),createdAt:Date.now()};
    state.messages.push(message);
    await replyToPrivateMessage(message);
    const replies=state.messages.filter(item=>item.author==='char'&&item.turnId===message.turnId);
    return replies.map(item=>{
      const picture=state.messages.find(row=>row.id&&row.id===item.charMedia?.id);
      return {text:item.text,media:item.charMedia,photo:Boolean(pic(item.photo)),voice:Boolean(item.generatedVoice),
        separate:picture&&picture!==item&&picture.author==='char'&&picture.role===item.role&&
          !picture.text&&!picture.attemptId&&Boolean(pic(picture.photo))};
    });
  },
  async seedAvatars(){
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=3;
    const frame=canvas.getContext('2d');
    frame.fillStyle='#ff2200';frame.fillRect(0,0,3,3);
    const source=canvas.toDataURL('image/png');
    state.roles.push({id:'synthetic-other-role',name:'Other fixture role',avatar:source});
    state.messages.push({role:state.roles[0].id,author:'char',text:'Historical photo fixture',photo:source});
    await save();
    return source.split(',')[1];
  },
  avatarState(){
    return {avatar:state.roles[0].avatar,others:state.roles.slice(1).map(role=>role.avatar),
      user:state.user?.avatar,photos:state.messages.filter(message=>message.photo).map(message=>message.photo)};
  },
  async avatarChat(text,master=true,enabled=true,reuse=false){
    const char=state.roles[0];
    route.roleId=char.id;
    openPage('chat');
    state.settings.behavior4=master;
    state.settings.behavior6=enabled;
    state.settings.charAutoImage=false;
    const setItem=Storage.prototype.setItem;
    if(text.endsWith('save-failure'))Storage.prototype.setItem=function(key,raw){
      if(key==='xiaoshouji-demo-v1'&&JSON.parse(raw).roles.find(role=>role.id===char.id)?.avatar!==char.avatar){
        globalThis.avatarQuotaFailures=(globalThis.avatarQuotaFailures||0)+1;
        throw new DOMException('Synthetic avatar quota failure.','QuotaExceededError');
      }
      return setItem.call(this,key,raw);
    };
    let message=state.messages.find(item=>item.role===char.id&&item.author==='user'&&item.text===text);
    if(!reuse||!message){
      message={role:char.id,author:'user',text,turnId:uuid(),createdAt:Date.now()};
      state.messages.push(message);
    }
    try{await replyToPrivateMessage(message);}
    finally{Storage.prototype.setItem=setItem;}
    return globalThis.imageFixtures.avatarState();
  },
  disableAvatar(){state.settings.behavior6=false;cancelAvatarChanges();},
  switchAvatarRole(){
    const char=state.roles[0];
    route.roleId='synthetic-other-role';
    stopChatJob(char.id);
  },
  conflictAvatar(){localStorage.setItem('xiaoshouji-demo-v1:restore-generation',uuid());},
  cancelPreview(){
    const char=state.roles[0];
    const row={role:char.id,author:'user',text:'Canceled private draft',id:uuid()};
    state.messages.push(row);
    messageMenu(row);
    const dialog=document.querySelector('dialog[open] [data-message=image]').closest('dialog');
    dialog.querySelector('[data-message=image]').click();
    dialog.close();
    state.messages.pop();
  },
  async run(){
    const char=state.roles[0];
    const message={id:uuid(),role:char.id,author:'char',text:'合成聊天原文',createdAt:Date.now()};
    state.messages.push({id:uuid(),role:char.id,author:'user',text:'A red canoe at sunrise'},
      {id:uuid(),role:'other',author:'user',text:'Other contact secret'},
      {id:uuid(),role:char.id,author:'user',revoked:true,text:'Withdrawn text'},
      message,{id:uuid(),role:char.id,author:'user',text:'Future message'});
    messageMenu(message);
    const dialog=document.querySelector('dialog[open] [data-message=image]').closest('dialog');
    dialog.querySelector('[data-message=image]').click();
    if(dialog.querySelector('[data-scene-preview],[data-message=confirmImage]'))throw Error('Unexpected scene review UI');
    const picture=()=>state.messages.find(row=>row.imageSourceId===message.id);
    for(let i=0;i<100&&!picture()?.photo;i++)await new Promise(resolve=>setTimeout(resolve,20));
    const manual=picture();
    if(message.photo||!manual?.id||manual.id===message.id||manual.text||manual.author!==message.author)
      throw Error('Expected a separate image message');
    state.messages=state.messages.filter(row=>row.text!=='Future message');
    const garden={count:1,charNote:'合成批注'};
    garden.image=await generateAppImage('Square botanical journal photograph of one mature potted Lemon tree. Entire stem, foliage and pot visible. Centered, natural soft light, light sage studio backdrop, no labels, no text.',AbortSignal.timeout(60000),'garden-image',undefined,{maxEdge:600});
    inspected.role=char.id;
    state.inspectedPhones??={};
    state.inspectedPhones[char.id]={content:{photos:[{title:'合成照片',prompt:'保留照片描述'}]}};
    const photo=probe.phoneSnapshot(char).content.photos[0];
    await inspectPhoneAction({dataset:{phone:'image',index:'0'}});
    await probe.shopGenerateImage({id:'fixture-product',title:'合成商品',description:'保留商品资料'});
    probe.editForumPreferences().images=true;
    if(!forumPreferences().images)throw Error('Fixture did not enable forum images');
    const random=Math.random;
    Math.random=()=>0;
    try{await generateForumPosts();}finally{Math.random=random;}
    const forum=forumData().posts.find(post=>post.text==='合成论坛帖子');
    const moment={id:uuid(),text:'合成朋友圈文字',author:char.id,comments:[],createdAt:Date.now()};
    state.posts.push(moment);
    await probe.addMomentImage(moment);
    return [manual.photo,garden.image,inspected.images.get(probe.phoneImageKey(char.id,photo)),shopData().images['fixture-product'],forum?.image,moment.photo]
      .map(image=>Boolean(pic(image)));
  },
  revokeSource(){
    const photo=state.messages.findLast(row=>row.imageSourceId);
    state.messages.find(row=>row.id===photo.imageSourceId).revoked=true;
  },
  async redraw(change){
    const message=state.messages.findLast(row=>row.imageSourceId);
    const source=state.messages.find(row=>row.id===message.imageSourceId);
    const earlier=state.messages.findLast(row=>row.text==='A red canoe at sunrise');
    const char=state.roles.find(row=>row.id===message.role);
    if(change==='edit')source.text+=' with an edit';
    if(change==='withdraw')earlier.revoked=true;
    if(change==='permission')char.permissions={...char.permissions,fixture:!char.permissions?.fixture};
    if(change==='revoke')source.revoked=true;
    const original=message.photo;
    const bubble=document.createElement('div');
    bubble.className='chat-photo';
    bubble.dataset.bubble=state.messages.indexOf(message);
    const thumbnail=new Image();
    thumbnail.className='photo';thumbnail.src=pic(message.photo);
    bubble.append(thumbnail);
    const savedPage=route.page,savedRole=route.roleId;
    route.page='chat';route.roleId=message.role;
    try{
      openChatBubble(bubble);
      const dialog=document.querySelector('dialog.chat-photo-preview[open]');
      await dialog.querySelector('[data-preview-regenerate]').onclick();
      const error=Boolean(dialog.querySelector('[role=status]').textContent);
      dialog.close();
      return {error,kept:original===message.photo,source:source.text,keys:Object.keys(message)};
    }finally{route.page=savedPage;route.roleId=savedRole;}
  },
  enableMoments(){
    // Both image model probes added photos. Start the image success/failure checks
    // after a text turn, outside the two-photo cooldown covered by social-feed-refresh.
    state.posts.push({id:uuid(),author:state.roles[0].id,text:'合成文字动态',comments:[],createdAt:Date.now(),visibility:'public'});
    openPage('feed');
  },
  openShop(){
    const character=probe.shopRole();
    state.messages.push({role:character.id,author:'user',text:'想买一只绿色杯子',createdAt:Date.now()});
    go('购物');
  },
  openPeek(){
    const image=document.createElement('canvas');
    image.width=image.height=4;
    state.user={name:'合成用户名字',avatar:image.toDataURL('image/png'),persona:'保留原始用户设定'};
    const char=state.roles[0];
    char.prompt='保留角色人设正文';
    go('查手机');
    inspected.role=char.id;inspected.section='home';render();
  },
  moments(){return state.posts.filter(post=>post.text==='合成自动配图').map(post=>Boolean(pic(post.photo)));},
  savedMedia(){return state.messages.filter(message=>message.charMedia).map(message=>message.charMedia.status);},
  disableMomentImages(){state.settings.momentsImages=false;}
};
`;

async function startImageServer(t,transport){
  // The OS can assign the probed port to another worker before Fastify binds.
  for(let attempt=1; ;attempt++){
    const listener=createServer();
    await new Promise((resolve,reject)=>listener.once('error',reject).listen(0,'127.0.0.1',resolve));
    const {port}=listener.address();
    await new Promise(resolve=>listener.close(resolve));
    const origin='http://127.0.0.1:'+port,repository=new ConfigRepository(':memory:');
    process.env.SNOW_PHONE_MUSIC_PORT=String(port);
    const base='https://language.example.test/v1/';
    repository.approve(base,0);
    const language=repository.save({label:'Synthetic language',base,key:'synthetic-text-key',model:'text-model',protocol:'openai-compatible',parameters:{}},1);
    repository.activate(language,2);
    const speech=repository.voice.save({revision:0,label:'Synthetic speech',base:'https://speech.example.test/v1/',key:'synthetic-voice-key',
      model:'voice-model',protocol:'elevenlabs-native',capability:'tts',voiceId:'fixture-voice',parameters:{}});
    repository.voice.activate(speech,1);
    const app=createCore({port,bootstrap:'synthetic_image_browser_access_1234',repository,approveAddress:async()=>{},transport});
    try{
      await app.listen({host:'127.0.0.1',port});
    }catch(error){
      await app.close();
      if(error.code!=='EADDRINUSE'||attempt>=3)throw error;
      // The legacy entry reads its allowed loopback port at module load.
      const localRequire=createRequire(import.meta.url);
      delete localRequire.cache[localRequire.resolve('../../snow-phone-music.cjs')];
      continue;
    }
    t.after(async()=>{app.server.closeAllConnections();await app.close();});
    return {origin,repository};
  }
}

test('manual and automatic chat images reuse only the current reference encoding',async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.route('https://fixture.invalid/',route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}));
  await page.goto('https://fixture.invalid/');
  await page.addScriptTag({content:readFileSync(new URL('../../frontend/images.js',import.meta.url),'utf8')});
  const stats=await page.evaluate(async png=>{
    const canvas=globalThis.document.createElement('canvas');
    canvas.width=canvas.height=1536;
    const ctx=canvas.getContext('2d'),pixels=ctx.createImageData(canvas.width,canvas.height);
    for(let i=0;i<pixels.data.length;i+=4){
      pixels.data[i]=(i*17>>>8)%256;pixels.data[i+1]=i%251;pixels.data[i+3]=255;
    }
    ctx.putImageData(pixels,0,0);
    const source=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.85));
    const char={id:'test',references:['ref']},message={role:'test',author:'user',text:'a private line'};
    let blob=source,encodes=0,reads=0;
    const timings=[],references=[],settings={activeId:'model',revision:1};
    const readsAtSettingsCompletion=[],pageWrites={saveVersion:1};
    let changeDuringSettings;
    const encode=globalThis.HTMLCanvasElement.prototype.toDataURL;
    globalThis.HTMLCanvasElement.prototype.toDataURL=function(...args){encodes++;return encode.apply(this,args);};
    const api=globalThis.createImages({
      state:{roles:[char],settings:{},user:{}},legacyStore:{requireVersion(){},media:{async blob(){reads++;return blob;}}},
      pic:Boolean,pageWrites,messages:()=>[message],eligibleChatContext:()=>true,appToolGranted:new Map(),
      toolBindingApi:{},modelClient:()=>settings,coreModelRequest:async()=>settings,uuid:()=>crypto.randomUUID(),
      requestGlobalText:async(_scene,_input,_signal,done)=>{done({});return '{"description":"a small white boat"}';},
      archiveModelOutput:async()=>{},imageAPI:async(path,{body})=>{
        if(path==='/settings'){
          await new Promise(resolve=>setTimeout(resolve,80));
          readsAtSettingsCompletion.push(reads);
          changeDuringSettings?.();
          return settings;
        }
        references.push(body.reference);
        return {image:'data:image/png;base64,'+png};
      }
    });
    const signal=new AbortController().signal;
    const manual=()=>api.generateMessageImage(message,signal);
    const auto=()=>api.generateChatScene('boat',signal,crypto.randomUUID(),char.id);
    for(const generate of [manual,auto,manual,auto]){
      const start=performance.now();
      await generate();
      timings.push(Math.round(performance.now()-start));
    }
    const repeated=encodes;
    blob=await (await fetch('data:image/png;base64,'+png)).blob();
    await auto();
    globalThis.dispatchEvent(new Event('pagehide'));
    await auto();
    changeDuringSettings=()=>{pageWrites.saveVersion++;blob=source;};
    await manual();
    changeDuringSettings=()=>{char.references=['other'];};
    const cancelled=await auto().then(()=>false,error=>error.message==='request_cancelled');
    return {timings,repeated,reads,readsAtSettingsCompletion,cancelled,encodes,count:references.length,same:references.slice(0,4).every(v=>v===references[0]),
      changed:references[4]!==references[0]&&references[4]===references[5]&&references[6]===references[0]};
  },png);
  t.diagnostic(JSON.stringify(stats));
  assert.equal(stats.repeated,1);
  assert.equal(stats.encodes,4);
  assert.equal(stats.reads,9);
  assert.deepEqual(stats.readsAtSettingsCompletion,[1,2,3,4,5,6,7,9]);
  assert.ok(stats.cancelled);
  assert.equal(stats.count,7);
  assert.ok(stats.same&&stats.changed);
});

test('image settings, visual compatibility and all apps use the active image model', {timeout:45000},async t=>{
  const calls=[],languageCalls=[],voiceCalls=[];
  let failImage=false,invalidAvatarImage=false,holdPreview,avatarPng,invalidScene=false,beforeSceneReply;
  const {origin,repository}=await startImageServer(t,async(url,request)=>{
      if(request.method==='GET')return Response.json({data:[{id:'fixture-image-a'}]});
      const body=JSON.parse(Buffer.from(request.body).toString());
      if(url.hostname==='speech.example.test'){
        voiceCalls.push({body,path:url.pathname,key:request.headers['xi-api-key']});
        return new Response(Uint8Array.of(255,251,144,100),{headers:{'Content-Type':'audio/mpeg'}});
      }
      if(url.pathname.endsWith('/images/generations')){
        calls.push({url:url.href,body,key:request.headers.Authorization,revision:repository.image.snapshot().revision});
        if(holdPreview)return holdPreview(request.signal);
        return failImage?Response.json({error:{code:'content_policy_violation'}},{status:400}):Response.json({data:[{b64_json:invalidAvatarImage?'aW52YWxpZA==':avatarPng??png}]});
      }
      languageCalls.push(body);
      if(body.messages[0].content.includes('visual scene director')){
        await beforeSceneReply?.();
        const content=JSON.stringify({description:invalidScene?'https://invalid.example.test':'A scarlet boat gliding over a lake at dawn.'});
        return Response.json({choices:[{message:{content}}]});
      }
      const last=body.messages.at(-1).content;
      const current=typeof last==='string'?last:last.find(part=>part.type==='text')?.text??'';
      if(body.stream&&current.startsWith('avatar fixture ')){
        const avatarAction=current.endsWith('none')?undefined:{type:'change_avatar',imagePrompt:'A portrait in a blue scarf.'};
        const event=JSON.stringify({choices:[{delta:{content:JSON.stringify({reply:'Avatar fixture reply.',avatarAction})}}]});
        return new Response('data: '+event+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
      }
      if(body.stream&&current.startsWith('multimodal fixture ')){
        const kind=current.endsWith('voice')?'voice':'image';
        const media=kind==='voice'?{kind,bubbleIndex:1}:{kind,bubbleIndex:1,description:'Original green cup on a table'};
        const event=JSON.stringify({choices:[{delta:{content:JSON.stringify({reply:['First bubble','Second bubble'],media})}}]});
        return new Response('data: '+event+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
      }
      const instruction=body.messages[0].content;
      const content=instruction.includes('fictional people')?JSON.stringify([{name:'Fixture',handle:'fixture',bio:'',text:'合成论坛帖子',comments:[]}]):
        instruction.includes('fictional shopping items')?JSON.stringify([{title:'合成购物模型商品',description:'绿色杯子',price:12,category:'其他'}]):
        instruction.includes('current user comment')?'合成角色回复':
        instruction.includes('refreshScope')?JSON.stringify({
          photos:[{title:'合成相册照片',caption:'合成相册文案',prompt:'一只绿色杯子'}],
          posts:[{caption:'合成短视频文案',imagePrompt:'小书店封面'}],
          books:[{title:'合成角色书名',author:'合成作者',annotation:'合成角色批注',progress:25}]
        }):
        JSON.stringify({text:'合成自动配图',imageDescription:'保留模型提供的原始画面描述'});
      return Response.json({choices:[{message:{content}}]});
    });
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:440,height:860},deviceScaleFactor:1});
  context.setDefaultTimeout(6000);
  await context.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
  const page=await context.newPage();
  const shots=process.env.SNOW_PHONE_IMAGE_SHOTS,baseline=process.env.SNOW_PHONE_IMAGE_BASELINE;
  if(shots)mkdirSync(shots,{recursive:true});
  let old=false;
  await page.route(origin+'/',async route=>{
    const response=await route.fetch(),html=old?readFileSync(baseline,'utf8'):await response.text();
    assert.match(html,old?/\r?\nrender\(\);\r?\ncompleteDeliveries\(\);/:/<script src="frontend\/start\.js"><\/script>/);
    await route.fulfill({response,body:old?html:probePhone(html,fixtures)});
  });
  async function settings(name){
    await page.goto(origin);
    await page.locator('#dock [data-go=settings]').click();
    await page.locator('[data-go='+name+']').click();
  }
  const shot=async(name)=>{
    const buffer=await page.screenshot({animations:'disabled'});
    if(shots)writeFileSync(join(shots,name+'.png'),buffer);
    return createHash('sha256').update(buffer).digest('hex');
  };
  for(const [name,label] of [['textModel','Synthetic language'],['voiceModel','Synthetic speech'],['imageModel',null]]){
    if(!baseline)break;
    const ready=()=>label?page.getByText(label,{exact:true}).waitFor():page.locator('[data-image-model=new]').waitFor();
    old=true;await settings(name);await ready();
    const before=await shot(name+'-before');
    old=false;await settings(name);await ready();
    assert.equal(await shot(name+'-after'),before);
  }
  await settings('imageModel');
  await page.evaluate(()=>globalThis.imageFixtures.refreshNote());
  assert.equal(languageCalls.length,0,'the desktop note scheduler has no model work in the image fixture');
  const form=page.locator('#imageModelForm');
  for(const [label,host,model] of [['Image A','first','fixture-image-a'],['Image B','second','fixture-image-b']]){
    await page.locator('[data-image-model=new]').click();
    assert.equal(await form.locator('.model-save button').count(),1);
    if(label==='Image A'&&shots)await shot('image-new');
    await form.locator('[name=label]').fill(label);
    await form.locator('[name=base]').fill('https://'+host+'.example.test/custom/v1');
    await form.locator('[name=key]').fill('synthetic-image-'+host);
    if(label==='Image A'){
      await form.locator('[data-image-model=list]').click();
      await form.getByText('已拉取 1 个模型。').waitFor();
      assert.equal(await form.locator('[name=model]').inputValue(),model);
    }else await form.locator('[name=model]').fill(model);
    await form.locator('[type=submit]').click();
    await page.getByText(label,{exact:true}).waitFor();
  }
  const cards=['Image A','Image B'].map(label=>page.locator('[data-model-row]').filter({hasText:label}));
  for(const [index,card] of cards.entries()){
    await card.locator('[data-image-model=activate]').click();
    await card.locator('.model-current').waitFor();
    if(index===0&&shots)await shot('image-list');
    await card.locator('[data-image-model=edit]').click();
    assert.equal(await form.locator('[name=key]').inputValue(),'');
    if(index===0){
      if(shots)await shot('image-edit');
      await form.locator('[data-image-model=preview]').click();
      await form.locator('[data-image-preview] img').waitFor();
      assert.match(await form.locator('[data-image-diagnostics] pre').textContent(),/"calls": 1/);
      let started,stopped;
      const ready=new Promise(resolve=>{started=resolve;});
      const cancelled=new Promise(resolve=>{stopped=resolve;});
      holdPreview=signal=>new Promise((_resolve,reject)=>{
        signal.addEventListener('abort',()=>{stopped();reject(signal.reason);},{once:true});
        started();
      });
      await form.locator('[data-image-model=preview]').click();
      await ready;
      await form.locator('[data-image-model=cancel]').click();
      await cancelled;
      await form.getByText('已取消生成。',{exact:true}).waitFor();
      assert.equal(await form.locator('[data-image-preview] img').count(),0);
      holdPreview=undefined;
    }
    await page.locator('#view [data-action=back]').click();
    const directors=()=>languageCalls.filter(call=>call.messages[0].content.includes('visual scene director')).length;
    const redraw=async(change='',failed=false)=>{
      const result=await page.evaluate(value=>globalThis.imageFixtures.redraw(value),change);
      assert.equal(result.error,failed);
      if(failed)assert.equal(result.kept,true);
      assert.doesNotMatch(result.keys.join(' '),/scene|prompt|description|cache/i);
      return result;
    };
    if(index===1){
      const beforeSwitch=directors();
      await redraw();
      assert.equal(directors(),beforeSwitch+1,'changing the active image model discards the old scene');
    }
    const initial=calls.length;
    await page.evaluate(()=>globalThis.imageFixtures.cancelPreview());
    assert.equal(calls.length,initial);
    assert.deepEqual(await page.evaluate(()=>globalThis.imageFixtures.run()),Array(6).fill(true));
    const batch=calls.slice(initial);
    assert.equal(batch.length,6);
    const director=languageCalls.findLast(call=>call.messages[0].content.includes('visual scene director'));
    const source=JSON.stringify(director.messages);
    assert.match(source,/A red canoe at sunrise/);
    assert.match(source,/合成聊天原文/);
    assert.doesNotMatch(source,/Other contact secret|Withdrawn text|Future message|Canceled private draft/);
    assert.match(batch[0].body.prompt,/scarlet boat/);
    assert.doesNotMatch(batch[0].body.prompt,/A red canoe|合成聊天原文|Other contact secret|Withdrawn text|Future message|Canceled private draft/);
    const host=index===0?'first':'second',model=index===0?'fixture-image-a':'fixture-image-b';
    assert.ok(batch.every(item=>item.url==='https://'+host+'.example.test/custom/v1/images/generations'&&
      item.body.model===model&&item.key==='Bearer synthetic-image-'+host&&item.body.n===1&&item.revision===3+index));
    const first=directors();
    await redraw();
    await redraw();
    assert.equal(calls.length,initial+8);
    assert.equal(directors(),first,'two redraws of an unchanged scene require no new language request');
    failImage=true;
    try{await redraw('',true);}finally{failImage=false;}
    assert.equal(calls.length,initial+9,'a failed redraw is never replayed');
    assert.equal(directors(),first);
    assert.equal((await redraw('edit')).source,'合成聊天原文 with an edit');
    assert.equal(directors(),first+1);
    await redraw('withdraw');
    assert.equal(directors(),first+2);
    assert.doesNotMatch(JSON.stringify(languageCalls.at(-1).messages),/A red canoe at sunrise/);
    await redraw('permission');
    assert.equal(directors(),first+3);
    if(index===1){
      repository.updateActiveParameters(repository.read().revision,{});
      const beforeInvalid=calls.length;
      invalidScene=true;
      try{await redraw('',true);}finally{invalidScene=false;}
      assert.equal(directors(),first+4,'the language configuration changed');
      assert.equal(calls.length,beforeInvalid);
      await redraw();
      assert.equal(directors(),first+5,'a rejected scene is never reused');
      const beforeRevoke=calls.length;
      beforeSceneReply=()=>page.evaluate(()=>globalThis.imageFixtures.revokeSource());
      try{await redraw('edit',true);}finally{beforeSceneReply=undefined;}
      assert.equal(calls.length,beforeRevoke,'withdrawal while waiting cancels image generation');
      assert.equal(directors(),first+6);
      await redraw('revoke',true);
      assert.equal(calls.length,beforeRevoke);
      assert.equal(directors(),first+6);
    }
  }
  await page.evaluate(()=>globalThis.imageFixtures.openShop());
  const beforeShop=calls.length;
  await page.locator('[data-shop=recommend]').click();
  await page.locator('img[alt="合成购物模型商品"]').waitFor();
  assert.equal(calls.length,beforeShop+1);
  assert.match(calls.at(-1).body.prompt,/绿色杯子/);
  await page.evaluate(()=>globalThis.imageFixtures.enableMoments());
  for(const removed of ['[data-moment-model]','[data-moment-image]','[data-setting=momentAutoImage]']){
    assert.equal(await page.locator(removed).count(),0);
  }
  const momentRequests=()=>languageCalls.filter(call=>call.messages[0].content.includes('imageDescription')).length;
  const before=momentRequests();
  await page.locator('[data-action=refreshMoments]').click();
  await page.waitForFunction(()=>globalThis.imageFixtures.moments().includes(true));
  assert.equal(momentRequests(),before+1);
  assert.match(calls.at(-1).body.prompt,/保留模型提供的原始画面描述/);
  const illustrated=page.locator('.moments-post').filter({hasText:'合成自动配图'}).first();
  await illustrated.locator('.moment-icon[data-comment-open]').click();
  await illustrated.locator('[name=comment]').fill('合成评论原文');
  if(shots)await shot('moments-composer');
  await illustrated.locator('[type=submit]').click();
  await illustrated.getByText(/合成角色回复/).waitFor();
  assert.ok(languageCalls.some(call=>call.messages.at(-1).content==='合成评论原文'));
  await illustrated.locator('[data-like]').click();
  await illustrated.locator('.moment-likes').waitFor();
  if(shots)await shot('moments-comments');
  failImage=true;
  await page.locator('[data-action=refreshMoments]').click();
  await page.getByText(/文字动态已保存/).waitFor();
  assert.deepEqual(await page.evaluate(()=>globalThis.imageFixtures.moments()),[true,false]);
  const post=page.locator('.moments-post').filter({hasText:'合成自动配图'}).first();
  const copy=post.locator('.post-copy');
  await copy.scrollIntoViewIfNeeded();
  const rect=await copy.boundingBox();
  await page.mouse.move(rect.x+5,rect.y+5);await page.mouse.down();
  await page.locator('.post-context').waitFor();
  await page.mouse.up();
  await page.locator('.post-context button[value=delete]').click();
  await page.waitForFunction(()=>globalThis.imageFixtures.moments().length===1);
  failImage=false;
  await page.evaluate(()=>globalThis.imageFixtures.disableMomentImages());
  const beforePlain={language:momentRequests(),image:calls.length};
  await page.locator('[data-action=refreshMoments]').click();
  await page.waitForFunction(()=>globalThis.imageFixtures.moments().length===2);
  assert.equal(momentRequests(),beforePlain.language+1);
  assert.equal(calls.length,beforePlain.image);
  await page.evaluate(()=>globalThis.imageFixtures.openPeek());
  await page.locator('[data-phone=photos]').click();
  const beforePeek=calls.length;
  await page.locator('[data-phone=sync]').click();
  await page.getByText('合成相册文案',{exact:true}).waitFor();
  await page.locator('img[alt="合成相册照片"]').waitFor();
  assert.equal(calls.length,beforePeek+1);
  await page.locator('[data-phone=back]').click();
  await page.locator('[data-phone=feed]').click();
  await page.locator('[data-phone=sync]').click();
  await page.getByText('合成短视频文案',{exact:true}).waitFor();
  await page.locator('img[alt="短视频封面"]').waitFor();
  assert.equal(calls.length,beforePeek+2);
  await page.locator('[data-phone=back]').click();
  await page.locator('[data-phone=books]').click();
  await page.locator('[data-phone=sync]').click();
  await page.getByText('合成角色书名',{exact:true}).waitFor();
  await page.locator('[data-phone=sync]:enabled').waitFor();
  await page.locator('.inspect-book details summary').first().click();
  await page.locator('.inspect-book .book-note p').filter({hasText:'合成角色批注'}).waitFor();
  assert.equal(calls.length,beforePeek+2);
  const peekRequest=languageCalls.findLast(call=>call.messages[0].content.includes('refreshScope'));
  const serialized=JSON.stringify(peekRequest);
  for(const original of ['合成用户名字','保留原始用户设定','保留角色人设正文'])assert.ok(serialized.includes(original));
  assert.match(peekRequest.messages.at(-1).content[1].image_url.url,/^data:image\/jpeg;base64,/);
  assert.ok(calls.slice(beforePeek).every(call=>!JSON.stringify(call.body).includes('data:image')));
  const chat=({kind,voice,image})=>page.evaluate(({kind,voice,image})=>
    globalThis.imageFixtures.chatMedia('multimodal fixture '+kind,voice,image),{kind,voice,image});
  const beforeChat={language:languageCalls.length,image:calls.length,voice:voiceCalls.length};
  const disabled=await chat({kind:'image',voice:false,image:false});
  assert.deepEqual(disabled.map(row=>row.text),['First bubble','Second bubble']);
  assert.ok(disabled.every(row=>!row.media));
  const autoVoice=await chat({kind:'voice',voice:true,image:false});
  assert.equal(autoVoice[1].media.status,'done');
  assert.equal(autoVoice[1].voice,true);
  assert.equal(voiceCalls.at(-1).body.text,'Second bubble');
  assert.equal(voiceCalls.at(-1).path,'/v1/text-to-speech/fixture-voice');
  const autoImage=await chat({kind:'image',voice:false,image:true});
  assert.equal(autoImage[1].media.status,'done');
  assert.equal(autoImage[1].photo,false);
  assert.equal(autoImage[1].separate,true);
  assert.match(calls.at(-1).body.prompt,/Original green cup/);
  assert.doesNotMatch(calls.at(-1).body.prompt,/multimodal fixture|Second bubble|A red canoe/);
  failImage=true;
  const failed=await chat({kind:'image',voice:false,image:true});
  failImage=false;
  assert.equal(failed[1].media.status,'failed');
  assert.equal(failed[1].text,'Second bubble');
  assert.equal(failed[1].photo,false);
  assert.equal(voiceCalls.length-beforeChat.voice,1);
  assert.equal(calls.length-beforeChat.image,2);
  assert.equal(languageCalls.slice(beforeChat.language).filter(call=>call.stream).length,4);
  let started;
  const mediaStarted=new Promise(resolve=>{started=resolve;});
  holdPreview=signal=>new Promise((resolve,reject)=>{
    started();
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  });
  const cancelled=chat({kind:'image',voice:false,image:true});
  await mediaStarted;
  await page.locator('#chatForm [data-action=cancelChat]').click();
  assert.equal((await cancelled)[1].media.status,'cancelled');
  holdPreview=undefined;
  const beforeReload={voice:voiceCalls.length,image:calls.length};
  await page.reload();
  assert.deepEqual(await page.evaluate(()=>globalThis.imageFixtures.savedMedia()),['done','done','failed','cancelled']);
  assert.equal(voiceCalls.length,beforeReload.voice);
  assert.equal(calls.length,beforeReload.image);
  const avatar=(text,master=true,enabled=true,reuse=false)=>page.evaluate(args=>
    globalThis.imageFixtures.avatarChat(...args),['avatar fixture '+text,master,enabled,reuse]);
  const differentPng=await page.evaluate(()=>globalThis.imageFixtures.seedAvatars());
  const originalAvatar=await page.evaluate(()=>globalThis.imageFixtures.avatarState());
  const imageBeforeAvatar=calls.length, languageBeforeAvatar=languageCalls.length;
  assert.deepEqual(await avatar('master-off',false,true),originalAvatar);
  assert.deepEqual(await avatar('avatar-off',true,false),originalAvatar);
  assert.deepEqual(await avatar('none'),originalAvatar);
  assert.equal(calls.length,imageBeforeAvatar);
  const changedAvatar=await avatar('success');
  assert.match(changedAvatar.avatar,/^data:image\/webp;base64,/);
  assert.notEqual(changedAvatar.avatar,originalAvatar.avatar);
  assert.deepEqual({...changedAvatar,avatar:originalAvatar.avatar},originalAvatar);
  assert.equal(calls.length,imageBeforeAvatar+1);
  assert.equal(languageCalls.length-languageBeforeAvatar,4);
  assert.deepEqual(await avatar('success',true,true,true),changedAvatar);
  assert.equal(calls.length,imageBeforeAvatar+1);
  failImage=true;
  assert.deepEqual(await avatar('provider-failure'),changedAvatar);
  failImage=false;
  invalidAvatarImage=true;
  assert.deepEqual(await avatar('invalid-image'),changedAvatar);
  invalidAvatarImage=false;
  avatarPng=differentPng;
  assert.deepEqual(await avatar('save-failure'),changedAvatar);
  assert.equal(await page.evaluate(()=>globalThis.avatarQuotaFailures),1);
  avatarPng=undefined;
  for(const [text,interrupt] of [['disabled','disableAvatar'],['switch','switchAvatarRole'],['conflict','conflictAvatar']]){
    let started,late;
    const ready=new Promise(resolve=>{started=resolve;});
    holdPreview=()=>new Promise(resolve=>{late=resolve;started();});
    const pending=avatar(text);
    await ready;
    if(text==='disabled'){
      const before=languageCalls.length;
      assert.deepEqual(await avatar(text,true,true,true),changedAvatar);
      assert.equal(languageCalls.length,before);
    }
    await page.evaluate(method=>globalThis.imageFixtures[method](),interrupt);
    late(Response.json({data:[{b64_json:differentPng}]}));
    assert.deepEqual(await pending,changedAvatar);
    holdPreview=undefined;
  }
  await page.reload();
  assert.deepEqual(await page.evaluate(()=>globalThis.imageFixtures.avatarState()),changedAvatar);
  for(const mode of ['expired','replaced']){
    let imageStarted,sendImage;
    const ready=new Promise(resolve=>{imageStarted=resolve;});
    holdPreview=()=>new Promise(resolve=>{sendImage=resolve;imageStarted();});
    const pending=avatar('session-'+mode);
    await ready;
    const sessionUrl=origin+'/api/v1/b2/session';
    await page.route(sessionUrl,async route=>{
      const response=await route.fetch();
      await page.evaluate(async()=>{
        let mark;
        const held=new Promise(resolve=>{mark=resolve;});
        void globalThis.navigator.locks.request('xiaoshouji-demo-v1',()=>new Promise(resolve=>{
          globalThis.releaseAvatarWriteLock=resolve;mark();
        }));
        await held;
      });
      await route.fulfill({response});
    },{times:1});
    const verified=page.waitForResponse(response=>response.url()===sessionUrl&&response.request().method()==='GET');
    sendImage(Response.json({data:[{b64_json:differentPng}]}));
    assert.equal((await verified).status(),200);
    await page.waitForFunction(async()=> (await globalThis.navigator.locks.query()).pending.some(lock=>lock.name==='xiaoshouji-demo-v1'));
    const expired=route=>route.fulfill({status:401,json:{error:'session_required'}});
    if(mode==='expired')await page.route(sessionUrl,expired);
    else await page.evaluate(()=>globalThis.SnowPhoneModelClient.connectCore('synthetic_image_browser_access_1234'));
    await page.evaluate(()=>globalThis.releaseAvatarWriteLock());
    assert.deepEqual(await pending,changedAvatar,mode);
    if(mode==='expired')await page.unroute(sessionUrl,expired);
    holdPreview=undefined;
  }
  let reloadStarted,lateReload;
  const reloadReady=new Promise(resolve=>{reloadStarted=resolve;});
  holdPreview=()=>new Promise(resolve=>{lateReload=resolve;reloadStarted();});
  const beforeAvatarReload=calls.length;
  const avatarReload=avatar('reload').catch(()=>{});
  await reloadReady;
  await page.reload();
  lateReload(Response.json({data:[{b64_json:differentPng}]}));
  await avatarReload;
  holdPreview=undefined;
  assert.deepEqual(await page.evaluate(()=>globalThis.imageFixtures.avatarState()),changedAvatar);
  assert.equal(calls.length,beforeAvatarReload+1);
  await settings('imageModel');
  await cards[1].locator('.model-current').waitFor();
  const box=await cards[1].boundingBox();
  await page.mouse.move(box.x+box.width-15,box.y+box.height/2);await page.mouse.down();
  await page.mouse.move(box.x+box.width-120,box.y+box.height/2,{steps:5});await page.mouse.up();
  await oncePhoneDialog(page,dialog=>dialog.accept());
  await cards[1].locator('[data-image-model=delete]').click();
  await cards[1].waitFor({state:'detached'});
  assert.equal(repository.image.read().activeId,null);
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/synthetic-image-/);
});
