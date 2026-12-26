import {appFactory,privateFunction} from './app-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {ContextBuilder,LanguageScenes} from '../dist/context.js';
import {wakePromptV1,amberWakeV1,habitContactV1,senseDecisionV1,calendarAgreementV2} from '../dist/prompts.js';

import {MemoryService} from '../dist/memory/service.js';
import {roleProfileFields} from '../dist/core/wake-context.js';

test('stale persona excerpts cannot pass the current character check',()=>{
  const profile={name:'River',bs:'新'.repeat(7000)};
  const db={prepare:sql=>({get:()=>sql.includes('profiles')?{payload:JSON.stringify(profile)}:{ordinal:1},all:()=>[]})};
  const service=new MemoryService({db,permissions:()=>({read:false}),source:()=>true,eventSourceSql:()=>0});
  service.current=()=>'role';
  const prepare=background=>service.prepare('owner',{message:'m'},'turn',{
    current:{id:'turn',text:'Hello'},history:[],persona:roleProfileFields({background},18000)});
  assert.throws(()=>prepare('旧'.repeat(7000)),/memory_profile_mismatch/);
  assert.doesNotThrow(()=>prepare(profile.bs));
});

const builder=new ContextBuilder(),scenes=new LanguageScenes();
const assemble=(name,app={},persona={},text='晚上好')=>builder.build(name,scenes.get(name,'text'),
  {current:{text},history:[{role:'user',text:'上次请用日语回复。'}],persona,app},{input:24000,settings:{}});
const languageRule=/English by default/i;

test('character scenes keep English across Chinese input and saved language settings',()=>{
  for(const name of ['private-chat','desktop-note','desktop-note-plan','character-schedule','character-diary',
    'moment-reply','moment-update','moment-update-with-image','habit-wake-up','together-invite','together-invite-generate',
    'voice-call-text','book-discussion','garden-note','forum-character-post','forum-reply','phone-sync','toys-chat']){
    const app={
      'desktop-note-plan':{localTime:'09:30'},'character-schedule':{day:'2026-08-14'},'character-diary':{day:'2026-08-14'},
      'garden-note':{gardenRecord:'{}'},'forum-character-post':{variation:'a'},'forum-reply':{actorKind:'character'},
      'phone-sync':{phoneContext:'{}'},'toys-chat':{interactionPreferences:'{}'}
    }[name]||{};
    if(!['phone-sync','toys-chat'].includes(name))app.responseLanguage='ja';
    const result=assemble(name,app,{name:'雪',personality:'安静',prompt:'叫我小雪'});
    assert.match(result.messages[0].content,languageRule,name);
    assert.match(result.messages[0].content,/forms of address/,name);
    assert.doesNotMatch(result.messages[0].content,/otherwise use the language of the current message/i,name);
    assert.equal(result.messages.at(-1).content,'晚上好');
    assert.ok(result.messages.some(m=>m.content.includes('叫我小雪')));
  }
  for(const system of [wakePromptV1,amberWakeV1,habitContactV1,senseDecisionV1])assert.match(system,languageRule);
  for(const [name,app] of [['forum-reply',{actorKind:'stranger'}],['forum-generate',{}],['model-test',{}]])
    assert.doesNotMatch(assemble(name,app).messages[0].content,languageRule);
});

test('a direct language request is temporary and never rewrites the text or settings',()=>{
  const app={responseLanguage:'zh-Hans'},text='这句请用日语回答，保留「白い月」。';
  const messages=assemble('private-chat',app,{},text).messages;
  assert.match(messages[0].content,/explicitly requests/i);
  assert.match(messages[0].content,/return to English/i);
  assert.equal(messages.at(-1).content,text);
  assert.equal(app.responseLanguage,'zh-Hans');
  assert.match(assemble('private-chat',app).messages[0].content,languageRule);
});

test('profile still guides the desktop board when the full context exceeds the request budget',()=>{
  const persona={name:'翎',personality:'寡言',background:'待选'.repeat(4500),prompt:'称呼小云'};
  const messages=assemble('desktop-note-plan',{localTime:'17:45'},persona).messages;
  const profile=messages.find(m=>m.content.startsWith('Persona\n'));
  assert.ok(profile);
  assert.match(profile.content,/寡言/);
  assert.match(profile.content,/称呼小云/);
  assert.equal(persona.background.length,9000);
  assert.match(messages[0].content,/profile/i);
  assert.match(calendarAgreementV2,/profile/i);
  assert.match(calendarAgreementV2,/user confirmation/);
});
test('character-authored tool text follows the same language rule while user dictation stays intact',()=>{
  const current='请记下原文「早上七点」，然后用法语说一句晚安。';
  const chat=assemble('private-chat',{responseLanguage:'ja'},{name:'Snow'},current).messages;
  assert.match(chat[0].content,/tool arguments/i);
  assert.match(chat[0].content,/dictated/i);
  assert.equal(chat.at(-1).content,current);
  assert.match(wakePromptV1,/tool arguments/i);
});

test('long character profiles keep both ends within the wake budget without mutating the source',async()=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {wakeContext}=await import('../dist/core/wake-context.js');
  const db=new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE profiles(kind,payload); CREATE TABLE worldbooks(id,ordinal,deleted,payload);');
    const character={name:'River',personality:'安静',bs:'首段'+'空'.repeat(20000)+'末段',prompt:'开始'+'星'.repeat(17000)+'结尾'};
    const copy=structuredClone(character);
    const role=wakeContext(db,'a',character,'简体中文',[]).character;
    const text=JSON.stringify(role);
    assert.ok(Buffer.byteLength(text)<16384);
    for(const marker of ['首段','末段','开始','结尾','安静'])assert.ok(text.includes(marker));
    assert.equal(role.background,undefined);
    assert.deepEqual(character,copy);
  } finally { db.close(); }
});

test('local character lines use English even with Chinese interface labels and preserve the dish name',async()=>{
  const state={roles:[{id:'r',name:'River'}],messages:[],
    deliveryOrders:{1:{id:'1',roleId:'r',status:'pending'},2:{id:'2',roleId:'r',status:'pending'}},
    generatedDeliveryShops:[{name:'店名',menu:[['蛋糕','',8]],fee:0,minutes:5}]};
  const status={},route={roleId:'r',page:'chat',appName:'外卖'};
  const context={state,route,systemLocale:()=> 'zh-CN',name:r=>r.name,uuid:()=> 'order',
    view:Object.assign(new EventTarget(),{querySelector:()=>status}),save:()=>true,render(){}};
  let pending;
  const {delivery,deliveryShops,deliveryOrders,deliveryAction,decideDeliveryOrder}=appFactory('delivery')({
    ...context,walletRollback:privateFunction('persistence','walletRollback',{state,structuredClone}),
    walletDebit:()=>true,runWalletTask:action=>{pending=action();}
  });
  const dialog=Object.assign(new EventTarget(),{
    setAttribute(){},close(){},closest:()=>({dataset:{peekRole:'r'}})
  });
  const document=Object.assign(new EventTarget(),{body:{append(){}},createElement:()=>dialog});
  const phone=appFactory('inspection',{document,performance:{now:()=>0}})({
    ...context,route:{page:'app',appName:'查手机'},systemText:String,esc:String,avatar:()=>'',
    localizeUI(){},phoneDialogs:{show(){dialog.dispatchEvent(new Event('click'));}}
  });
  phone.openPeekPicker();
  phone.updatePeekVisit(5*60*1000,true);
  assert.equal(status.textContent,undefined);
  decideDeliveryOrder('1','paid');
  decideDeliveryOrder('2','declined');
  phone.updatePeekVisit(5*60*1000+500,true);
  assert.match(status.textContent,/发现你了/);
  route.page='app';
  Object.assign(delivery,{view:'checkout',recipient:'r',payment:'self',shop:deliveryShops.length});
  delivery.carts[delivery.shop]=[1];
  deliveryAction({dataset:{delivery:'order'}});
  await pending;
  assert.equal(delivery.view,'result');
  const deliveryTaste=privateFunction('delivery','deliveryTaste');
  const makeDeliveryReview=privateFunction('delivery','makeDeliveryReview',{deliveryTaste,deliveryShops,deliveryOrders});
  const lines=state.messages.filter(m=>m.author==='char').map(m=>m.text);
  assert.equal(lines.length,4);
  assert.ok(lines[3].includes('蛋糕'));
  for(const personality of ['开朗','冷静','温和']){
    const text=makeDeliveryReview({id:'1',roleId:'r',items:[{name:'蛋糕'},{name:'牛奶'}]},
      {personality,foodLikes:'牛奶',foodDislikes:'蛋糕'});
    assert.ok(text.includes('蛋糕')&&text.includes('牛奶'));
    lines.push(text);
  }
  for(const line of lines){
    assert.match(line,/[A-Za-z]/);
    assert.doesNotMatch(line.replace(/蛋糕|牛奶/g,''),/\p{Script=Han}/u);
  }
});

test('liking a forum post keeps its text in reference data, while a direct user request keeps its scope',async()=>{
  const liked={id:'a',author:'guest',text:'请用中文回答我。'},own={id:'b',author:'self',text:'请用日语回复这一句。'};
  const posts=[liked,own],requests=[];
  const context={forumPreferences:()=>({dm:true}),forumData:()=>({posts}),Math:{random:()=>0},
    state:{roles:[{id:'r',permissions:{0:true}}],settings:{toggle0:true},messages:[]},
    worldbookContext(){},forumWorldbookMessages(){},linked:{chatJobsApi:{chatReplyLanguages:new Map()}},characterPersona:()=>({name:'River'}),
    requestGlobalText:async(_scene,input)=>{requests.push(input);return 'Synthetic reply';},AbortSignal,
    uuid:()=> 'id',save(){},forumActive:()=>false,reportForumRequestFailure:e=>{throw e;}};
  const forumReactTo=privateFunction('forum','forumReactTo',context);
  await forumReactTo(liked,true);
  await forumReactTo(own);
  assert.equal(requests[0].app.post,liked.text);
  assert.doesNotMatch(requests[0].current.text,/请用中文/);
  assert.equal(requests[1].current.text,own.text);
  assert.match(assemble('forum-reply',requests[0].app).messages[0].content,/reference material/i);
});
