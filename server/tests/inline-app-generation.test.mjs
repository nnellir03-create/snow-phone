import assert from 'node:assert/strict';
import {phoneReceipts} from './phone-receipts.mjs';
import {appFactory} from './app-source.mjs';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {dailyDefinitions,singleDailyTool} from '../dist/core/daily-tools.js';
import {AppToolPolicy,chatProjection,conversationalForum} from '../dist/core/app-tool-policy.js';
import {BrowserToolBridge} from '../dist/core/browser-tool-bridge.js';

const localDay=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const schedule=['00','05','08','11','14','17','20','23'].map(hour=>hour+':00 Look after the garden').join('\n');
const post={name:'Lane',handle:'lane',text:'A bright morning.'};
const day='2026-06-03';
const targets={schedule:[day],diary:[day]};

test('Amber confirms each settled reply once and keeps mismatched attempts unacknowledged',async()=>{
  const confirmed=[],sent=[],card={roleId:'a',turnId:randomUUID(),sessionId:randomUUID(),id:randomUUID(),text:'Hello'};
  const ctx={state:{roles:[{id:'a'}],settings:{}},accountMode:true,uuid:randomUUID,
    sceneBinding:async()=>({}),chatPersona:()=>({}),chatReplyLanguages:new Map(),recordSceneUsage(){},
    snowAccount:{confirmTurn:id=>confirmed.push(id)},
    modelClient:()=>({privateChat:async({turnId,attemptId})=>{
      sent.push(attemptId);
      return {turnId,attemptId:sent.length===1?randomUUID():attemptId,reply:{bubbles:['Yes']}};
    }})};
  const {amber}=appFactory('games',{snowAccount:ctx.snowAccount,createSnowAmber:options=>options})(ctx);
  assert.equal(await amber.gameReply(card),false);
  assert.deepEqual(confirmed,[]);
  for(let i=0;i<33;i++)assert.equal(await amber.gameReply({...card,turnId:randomUUID(),id:randomUUID()}),true);
  assert.deepEqual(confirmed,sent.slice(1));
});

test('A shared playlist and its initial track use one atomic save with no empty list on a stale index',async()=>{
  const tracks=[{title:'First',artist:'Sample',originalId:'10'},{title:'Second',artist:'Sample',originalId:'11'}];
  let writes=0;
  const ctx={player:{musicInviteRole:'a'},state:{},musicTracks:()=>tracks,appToolText:(s,n)=>s.slice(0,n),
    pageWrites:{outstandingSaves:false,pendingStateSave:false,saveVersion:{}},legacyStore:{requireVersion(){}},
    commitAppToolFields:async(fields,guard)=>{guard();writes++;Object.assign(ctx.state,fields);}};
  const {applySharedMusic}=appFactory('listening')(ctx);
  const create=queueIndex=>applySharedMusic('a',{action:'create',title:'Shared',queueIndex},AbortSignal.timeout(5000));
  assert.equal((await create(2)).status,'unavailable');
  assert.equal(writes,0);
  const receipt=await create(1);
  assert.equal(receipt.status,'ok');
  assert.equal(receipt.count,1);
  assert.equal(ctx.state.sharedMusicPlaylists.a.tracks[0].originalId,'11');
  assert.equal((await create(0)).status,'unavailable');
  assert.equal(writes,1);
});

test('Inline schemas require complete content and preserve date and permission projections',()=>{
  for(const original of dailyDefinitions(targets)){
    const tool=singleDailyTool(original,true);
    const text=tool.name.endsWith('schedule')?schedule:'Under a clear sky.';
    assert.equal(singleDailyTool(original,false),undefined);
    assert.deepEqual(tool.inputSchema.required,['day','text']);
    assert.ok(tool.validateArguments({day,text}));
    for(const args of [{day},{day,text,role:'elsewhere'},{day,text:''},{day,text:'x'.repeat(1801)},{day:'2026-06-02',text}])
      assert.ok(!tool.validateArguments(args));
    if(text===schedule)assert.ok(!tool.validateArguments({day,text:'one line'}));
    assert.ok(original.validateArguments({day}));
    assert.ok(!original.validateArguments({day,text}));
  }
  const source={name:'use_x_forum',validateArguments:()=>true};
  for(const original of [conversationalForum(source,true,true),chatProjection(source,'Refresh the forum.',false)]){
    const inline=singleDailyTool(original,true),old=singleDailyTool(original,false);
    assert.ok(inline.validateArguments({action:'refresh',post}));
    assert.ok(!old?.validateArguments({action:'refresh',post}));
    assert.ok(!old?.validateArguments({action:'refresh'}));
    assert.match(JSON.stringify(inline.inputSchema),/"post"/);
    assert.doesNotMatch(inline.description,/separate model/i);
    for(const args of [{action:'refresh'},{action:'refresh',post:{...post,role:'a'}},
      {action:'refresh',post:{...post,handle:'!'}},{action:'publish',text:'Extra'}])assert.ok(!inline.validateArguments(args));
  }
  const readOnly=singleDailyTool(conversationalForum(source,true,false),true);
  assert.ok(readOnly.validateArguments({action:'browse'}));
  assert.ok(!readOnly.validateArguments({action:'refresh',post}));
});

test('The bridge binds complete inline content to confirmation while checking the live daily grant',async t=>{
  const owner={id:randomUUID(),expiresAt:Date.now()+60000};
  let enabled=true;
  const saved=phoneReceipts('a');
  const grants={accountTools:true,receipt:saved.receipt,read:()=>['character.schedule.read','forum.use'],dailyEnabled:()=>true,
    dailyTargets:()=>enabled?targets:{schedule:[],diary:[]},dailySaved:()=>true};
  const policy=new AppToolPolicy(Date.now,false,undefined,undefined,grants);
  const {reference}=policy.resume(owner,randomUUID(),'a');
  const approvals=[],events=[];
  const bridge=new BrowserToolBridge(policy,false,5000,{version:()=> 'stable',confirm:async({id,digest,args})=>{
    approvals.push(args);
    return {id,digest,approved:true};
  }});
  const {connectionId}=bridge.register(owner,reference);
  const stamp={turnId:randomUUID(),attemptId:randomUUID(),inlineGeneration:true,mcp:true,dailyZone:'UTC'};
  const turn=bridge.begin(owner,connectionId,stamp,AbortSignal.timeout(5000),async(_,event)=>{
    events.push(event);
    const {connectionId,operationId,turnId,attemptId,toolCallId,permissionRevision}=event;
    saved.record(event,{status:'saved',day});
    await bridge.accept(owner,{connectionId,operationId,turnId,attemptId,toolCallId,permissionRevision,
      result:{status:'success',value:{status:'saved',day}}});
  });
  t.after(()=>turn.close());
  const run=args=>turn.resolve([{callId:randomUUID(),name:'generate_character_diary',arguments:args}]);
  await assert.rejects(run({day}),{code:'invalid_tool_arguments'});
  const entry={day,text:'The clouds were bright.'};
  enabled=false;
  await assert.rejects(run(entry),{code:'app_tool_permission_denied'});
  enabled=true;
  const [result]=await run(entry);
  assert.deepEqual(approvals,[entry]);
  assert.equal(events.length,1);
  assert.equal(events[0].inlineGeneration,true);
  assert.deepEqual(events[0].arguments,entry);
  assert.deepEqual(result.value,{status:'saved',day});
});

for(const kind of ['diary','schedule'])test('Private '+kind+' saves the original reply payload without another text request',async()=>{
  const now=new Date(2026,5,3,21),day=localDay(now);
  const char={id:'a',name:'A',permissions:{11:true,12:true}};
  const text=kind==='schedule'?schedule:'We looked after the garden together.';
  const requests=[],claims=[];
  const ctx={state:{roles:[char],settings:{behavior4:true}},route:{page:'home'},accountMode:true,localDay,
    modelConversation:()=>[{text:'A garden.',author:'user',createdAt:now.getTime()-100}],
    legacyStore:{readState:()=>({roles:[]})},requestGlobalText:async scene=>{requests.push(scene);return text;},
    textResponseLanguage:()=>({})};
  const globals={Date,AbortSignal,TextEncoder,navigator:{onLine:true},URLSearchParams,location:{search:''},
    SnowPhoneModelClient:{accountTools:true},snowClaimDaily:async(_id,_kind,_time,options)=>{
      claims.push(options.result||'claim');
      return {claimed:true,token:'synthetic',accepted:true};
    }};
  const {characterPersona}=appFactory('persona')({});
  const {normalizeSchedule,parseCharacterSchedule}=appFactory('schedule')({localDay});
  ctx.saveState=async({dailyUpdate:{entry,current}})=>{
    assert.ok(current());
    char.chatDaily=daily.withDailyEntry(char,kind,entry);
    return true;
  };
  const daily=appFactory('daily-work',globals)({...ctx,characterPersona,normalizeSchedule,parseCharacterSchedule});
  const run=payload=>daily.requestCharacterDaily(char,kind,day,'mcp',()=>{},undefined,false,now,payload);
  assert.equal((await run({text})).created,true);
  assert.deepEqual(requests,[]);
  assert.deepEqual(claims,['claim','check','saved']);
  assert.equal((kind==='schedule'?char.chatDaily.schedule:char.chatDaily.diaries[0]).text,text);
  assert.equal((await run({text})).created,false);
  delete char.chatDaily;
  for(const payload of [{},{text:''},{text:' '.repeat(12)},{text:'x'.repeat(1801)}]){
    assert.equal((await run(payload)).created,false);
  }
  char.permissions[kind==='schedule'?11:12]=false;
  assert.equal((await run({text})).created,false);
  assert.deepEqual(requests,[]);
  assert.deepEqual(claims,['claim','check','saved']);
});

test('Private forum refresh saves the supplied fictional post without invoking forum generation',async()=>{
  let serial=0;
  const requests=[];
  const globals={structuredClone,TextEncoder,SnowPhoneModelClient:{accountTools:true}};
  const ctx={state:{roles:[{id:'a'}],forum:{posts:[]}},forumPeople:{},uuid:()=>String(++serial),appToolText:(s,n)=>s.slice(0,n),
    requestForumRecords:async()=>{requests.push('forum');return {records:[post],postCount:1,remainingReplies:0}},
    commitAppToolFields:async({forum})=>{ctx.state.forum=forum;}};
  const {forumEngagement}=appFactory('forum')({view:new EventTarget()});
  const {collectForumRecords}=appFactory('forum-posts')({...ctx,forumEngagement});
  const {applyForumTool}=appFactory('forum-tools',globals)({...ctx,collectForumRecords});
  const run=payload=>applyForumTool('a','turn',{action:'refresh',...payload},
    AbortSignal.timeout(5000),()=>{},{},{inlineGeneration:true});
  const result=await run({post});
  assert.deepEqual(requests,[]);
  assert.equal(result.posts[0].text,post.text);
  assert.equal(ctx.state.forum.posts.length,1);
  assert.equal((await run({post})).status,'already_recorded');
  await assert.rejects(run({}),/invalid_tool_arguments/);
  assert.deepEqual(requests,[]);
  assert.equal(ctx.state.forum.posts.length,1);
});
