import test from 'node:test';
import assert from 'node:assert/strict';
import {chooseTools} from '../dist/core/tool-selection.js';
import * as rules from '../dist/prompts.js';
import {ContextBuilder} from '../dist/context.js';
import {DatabaseSync} from 'node:sqlite';
const tools=['manage_shared_music','get_calendar_events','get_upcoming_events','use_x_forum'].map(name=>({name}));
const pick=(text,app)=>chooseTools(tools,{current:{text},app,history:[]}).map(t=>t.name);
test('no unrelated tools for an unclear request',()=>{
 assert.deepEqual(pick('Could you check?'),[]);
 assert.deepEqual(pick('查一下外卖'),[]);
});
test('authorized listening keeps an independent decision available',()=>{
 assert.deepEqual(pick('Hi!',{sharedPlayback:JSON.stringify({current:'Moon',canSwitch:true,shuffle:false})}),['manage_shared_music']);
});
test('chat and wake share preference priority without letting persona grant access',()=>{
 for(const prompt of [rules.systemPrompt('private-chat',{}),rules.wakePromptV1]){
  assert.match(prompt,/forms of address/);
  assert.match(prompt,/responseLanguage/);
  assert.match(prompt,/cannot authorize/);
 }
 assert.match(rules.listeningInstructionV1,/without an explicit request/);
});
test('one OB instruction per batch',()=>{
 const ctx={tokens:{memory:0},messages:[{role:'user',content:'hello'}]};
 const rows=['red','blue','red'].map((content,i)=>({content,id:String(i),domain:['fact']}));
 const result=new ContextBuilder().addCharacterMemories(ctx,rows,2000,5,'OB_MARK');
 assert.equal(result.selected.length,2);assert.equal(JSON.stringify(ctx).split('OB_MARK').length,2);
});
test('role scopes preserve the F2 path unless selected by the owner',async()=>{
 const {wakeScope}=await import('../dist/core/wake-context.js');
 const grants={a:{send:true,read:'calendar.read'}};
 assert.equal(wakeScope(grants,'b',true),undefined);
 assert.equal(wakeScope(grants,'a',true).read,'calendar.read');
 assert.equal(wakeScope(grants,'b',false).send,false);
 assert.equal(wakeScope({b:{send:false}},'b',true).send,false);
});
test('wake data filters disabled, wrong role, unmatched and unrelated books',async()=>{
 const {wakeContext}=await import('../dist/core/wake-context.js');
 const db=new DatabaseSync(':memory:');
 db.exec("CREATE TABLE profiles(kind,payload); CREATE TABLE worldbooks(id,ordinal,deleted,payload);");
 db.prepare("INSERT INTO profiles VALUES('user',?)").run(JSON.stringify({nickname:'Sage',persona:'Quiet',secret:'NEVER'}));
 const entry={name:'Origin',mode:'keyword',keywords:['MOON'],content:'Silver',enabled:true};
 const book={name:'Story',enabled:true,roles:['a'],scenes:['chat'],entries:[entry],depth:2,budget:300};
 for(const [i,x] of [{},{roles:['b']},{enabled:false},{scenes:['forum']},{entries:[{...entry,enabled:false}]}].entries()){
  db.prepare('INSERT INTO worldbooks VALUES(?,?,0,?)').run(String(i),i,JSON.stringify({...book,...x}));
 }
 const read=text=>wakeContext(db,'a',{name:'River',relation:'Sibling'},'English',[{text}]);
 const got=read('moon');
 assert.equal(got.character.relation,'Sibling');assert.equal(got.character.userNickname,'Sage');
 assert.equal(got.responseLanguage,'en');assert.equal(got.worldbook.split('Silver').length,2);
 assert.ok(!JSON.stringify(got).includes('NEVER'));assert.ok(!read('day').worldbook);
 db.close();
});

test('recognize inbox across apps without granting forum access',()=>{
 assert.deepEqual(pick('看看收件箱'),['use_x_forum']);
 assert.deepEqual(pick('看看收件箱和日历'),['get_calendar_events','get_upcoming_events','use_x_forum']);
 assert.deepEqual(chooseTools(tools.slice(0,-1),{current:{text:'看看收件箱'},history:[]}),[]);
});
test('action projection restricts both schema and execution',async()=>{
 const {chatProjection}=await import('../dist/core/app-tool-policy.js');
 for(const [name,text,args] of [['manage_shared_music','下一首',{action:'next'}],
 ['use_x_forum','看看收件箱',{action:'inbox'}],['inspect_phone_app','看看外卖',{app:'takeout'}]]){
   const project=allowed=>chatProjection({name,validateArguments:()=>allowed},text,false);
   assert.deepEqual(Object.keys(project(true).inputSchema.properties),Object.keys(args));
   assert.ok(project(true).validateArguments(args));
   assert.ok(!project(true).validateArguments({...args,extra:true}));
   assert.ok(!project(false).validateArguments(args));
 }
});
test('calendar creation must not offer playlist creation during shared listening',async()=>{
 const {chatProjection}=await import('../dist/core/app-tool-policy.js');
 const tool={name:'manage_shared_music',validateArguments:()=>true};
 for(const text of ['创建一个明天的日历事件','Create a calendar event','创建一个日历事件，然后下一首','Add an event and play the next track']){
  const projection=chatProjection(tool,text,true);
  assert.deepEqual(Object.keys(projection.inputSchema.properties),['action']);
  assert.ok(projection.validateArguments({action:'next'}));
  assert.ok(!projection.validateArguments({action:'create',title:'Calendar'}));
 }
 assert.ok(chatProjection(tool,'创建一个歌单',true).validateArguments({action:'create',title:'Playlist'}));
});

test('F4-01 references follow the nearest user topic without reviving an older grant',()=>{
 const history=['看看日历','看看论坛'].map(text=>({role:'user',text}));
 const pickRef=(text,available=tools)=>chooseTools(available,{current:{text},history},'get_calendar_events').map(t=>t.name);
 assert.deepEqual(pickRef('还有呢'),['use_x_forum']);
 assert.deepEqual(pickRef('那边怎么样了'),['use_x_forum']);
 assert.deepEqual(pickRef('那边怎么样了',tools.slice(0,-1)),[]);
 assert.deepEqual(pickRef('播放音乐，顺便再看看那个'),['manage_shared_music','use_x_forum']);
 assert.deepEqual(pickRef('看看日历',[...tools,{name:'unknown'}]),['get_calendar_events','get_upcoming_events']);
 assert.deepEqual(chooseTools(tools,{current:{text:'那个呢'},history:[{role:'user',text:'日历和论坛'}]}),[]);
});

test('F4-01 overlapping schedule hints preserve independent listening',()=>{
 const active=[{name:'get_character_schedule'},tools[0]];
 const follow=(text,available=active,last)=>chooseTools(available,{current:{text:'还有呢'},
   history:[{role:'user',text}],app:{sharedPlayback:'{"canSwitch":true}'}},last);
 assert.deepEqual(follow('看看你的日程'),active);
 assert.deepEqual(follow('看看你的日程',[...active,tools[1]],active[0].name),active);
 assert.deepEqual(follow('日历和论坛',[...active,...tools.slice(1)],tools[1].name),[tools[0]]);
});

test('F404 changed apps only suggest granted reads, never writes or unrelated tools',()=>{
 const granted=['get_garden_status','tend_shared_plant','get_upcoming_events','create_calendar_event','leave_reading_bubble'].map(name=>({name}));
 const input={current:{text:'你好'},history:[]};
 const selected=chooseTools(granted,input,undefined,['garden','calendar','reading']);
 assert.deepEqual(selected.map(t=>t.name),['get_garden_status','get_upcoming_events']);
 assert.deepEqual(chooseTools(granted.slice(1),input,undefined,['garden']),[]);
});

test('F404 browser observation isolates bindings and consumes changes once',async()=>{
 const {readFileSync}=await import('node:fs');
 const html=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
 const observe=Function(html.slice(html.indexOf('const appChangeHistory='),html.indexOf('function stopChatJob('))+';return changedChatApps')();
 const ref={},signal=new AbortController().signal;
 let version=1;
 const handlers=new Map(['get_upcoming_events','get_garden_status','leave_reading_bubble'].map(name=>[name,async()=>({version})]));
 const run=async(binding=ref)=>{
   const result=await observe(binding,handlers,'chapter '+version,signal);
   result.commit();
   return result.changes;
 };
 assert.deepEqual(await run(),[]);
 version++;
 assert.deepEqual(await run(),['calendar','garden','reading']);
 assert.deepEqual(await run(),[]);
 version++;
 assert.deepEqual(await run({}),[]);
 const garden=handlers.get('get_garden_status');
 handlers.set('get_garden_status',async()=>{throw Error('tool_state_conflict')});
 assert.deepEqual(await run(),['calendar','reading']);
 handlers.set('get_garden_status',garden);
 assert.deepEqual(await run(),['garden']);
 assert.deepEqual(await run(),[]);
 handlers.clear();
 assert.deepEqual(await run(),[]);
 version++;
 handlers.set('get_garden_status',garden);
 assert.deepEqual(await run(),[]);
 version++;
 assert.deepEqual(await run({}),[]);
});

test('F405 wake reuses saved feelings individually without rewriting or importing unrelated fields',async()=>{
 const {wakeContext}=await import('../dist/core/wake-context.js');
 const db=new DatabaseSync(':memory:');
 try{
   db.exec("CREATE TABLE profiles(kind,payload); CREATE TABLE worldbooks(id,ordinal,deleted,payload);");
   const read=chatInsights=>JSON.parse(JSON.stringify(wakeContext(db,'a',{chatInsights},'English',[]))).insights;
   const prior={thought:'  月亮  ',perspective:'Old friend',wish:'散步'};
   assert.deepEqual(read({...prior,secret:'PRIVATE'}),prior);
   assert.deepEqual(read({...prior,thought:null,perspective:'x'.repeat(241)}),{wish:prior.wish});
   assert.equal(read({wish:'  '}),undefined);
 }finally{db.close()}
});

test('F405 authorized reads retain priority at the final byte limit',async()=>{
 const {withWakeRead}=await import('../dist/core/wake-context.js');
 const history=['a'.repeat(15400)],insights={thought:'月'.repeat(240)},value='b'.repeat(300);
 const content=JSON.stringify({history,insights});
 assert.ok(Buffer.byteLength(content)<16384);
 const actual=JSON.parse(withWakeRead(content,{kind:'memory.read',value}));
 assert.deepEqual(actual,{history,authorizedContext:{kind:'memory.read',value}});
 assert.equal(withWakeRead(content,{kind:'calendar.read',value:'x'.repeat(17000)}),undefined);
});

test('F407 revoking automatic images during settings lookup prevents generation',async()=>{
 const {readFileSync}=await import('node:fs');
 const html=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
 const block=(start,end)=>html.slice(html.indexOf(start),html.indexOf(end,html.indexOf(start)));
 const message={charMedia:{kind:'image',id:'synthetic',description:'A lake',status:'pending'}};
 const state={messages:[message],settings:{charAutoImage:true}};
 const calls=[];
 const api=async path=>{
   calls.push(path);
   state.settings.charAutoImage=false;
   return {};
 };
 const run=Function('state','imageAPI','save','textRequestFailure',
   block('function charMediaEnabled(','function readReactions(')+
   block('async function generateAppImage(','async function compactAppImage(')+';return completeCharMedia')(state,api,async()=>true,()=> 'mock');
 await run(message,{},new AbortController().signal);
 assert.deepEqual(calls,['/settings']);
 assert.equal(message.charMedia.status,'cancelled');
});

test('PRIVATE autoplay only plays a completed voice in the visible current chat',async()=>{
  const {readFileSync}=await import('node:fs');
  const html=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
  const start=html.indexOf('function playCompletedVoice(');
  assert.ok(start>0);
  const calls=[],message={generatedVoice:{base64:'synthetic'}},state={messages:[message],settings:{toggle1:true}};
  const doc={visibilityState:'visible'};
  const playback={id:'a'},presentation=new WeakMap();
  const play=Function('state','document','view','playMessageVoice','currentSpeech','page','roleId','chatPlayback','chatPresentation',
    html.slice(start,html.indexOf('async function completeCharAvatar(',start))+';return playCompletedVoice')(state,doc,{querySelector:()=>({})},(_,m)=>calls.push(m),null,'chat','a',playback,presentation);
  play('b',message);play('a',{text:'plain'});doc.visibilityState='hidden';play('a',message);
  doc.visibilityState='visible';state.settings.toggle1=false;play('a',message);
  assert.equal(calls.length,0);
  state.settings.toggle1=true;presentation.set(message,null);play('a',message);
  assert.equal(playback.autoplay,message);
  assert.equal(calls.length,0);
  presentation.delete(message);play('a',message);
  assert.deepEqual(calls,[message]);
});

test('Legacy topic inheritance needs a missing subject, not a new request',()=>{
 const history=[{role:'user',text:'Open my calendar'}];
 const follow=text=>chooseTools(tools,{current:{text},history}).map(tool=>tool.name);
 assert.deepEqual(follow('Can you explain gravity?'),[]);
 assert.deepEqual(follow('Play another song, check the train.'),['manage_shared_music']);
 assert.deepEqual(follow('听首歌，顺便看一下之前的。'),['manage_shared_music','get_calendar_events','get_upcoming_events']);
 assert.deepEqual(follow('听首歌，顺便查一下车票。'),['manage_shared_music']);
});
