import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import {chromium} from 'playwright';
import {oncePhoneDialog} from '../../tests/phone-dialogs.cjs';
import {BrowserToolBridge} from '../dist/core/browser-tool-bridge.js';
import {account,origin,routeAccount} from './web-account-fixture.mjs';

const html=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
const fragment=(from,to)=>html.slice(html.indexOf(from),html.indexOf(to,html.indexOf(from)));

test('onlyPending counts only future unnotified gifts from this role',async()=>{
  const turnId=randomUUID(),now=Date.now();
  const gift={roleId:'a',recipientId:'user',payment:'character',lines:[{title:'Tea'}],arrivesAt:now+60000};
  const orders=[{...gift,id:'legacy',arrivesAt:undefined},{...gift,id:'elapsed',arrivesAt:now},{...gift,id:'recorded',notifiedAt:0},
    {...gift,id:'known',notifiedAt:now},{...gift,id:'other',roleId:'b'},{...gift,id:'future'}];
  const state={messages:[{role:'a',author:'user',turnId,text:'请加急送达'}],shopping:{orders}};
  const ctx={state,roleId:'a',page:'chat',document:{hidden:false},outstandingSaves:0,pendingStateSave:false,
    saveVersion:1,legacyStore:{},voiceAddressText:zh=>zh,declinesSpending:()=>false,
    commitAppToolFields:async fields=>Object.assign(state,fields)};
  runInNewContext(fragment('const shopStages=','function shopRefresh(')+
    fragment('function uniqueNamedGift(','async function shopPlaceOrder('),ctx);
  const actions=new Map(),guard=()=>{};
  guard.permit=async()=>{};
  ctx.registerShopNoteTools(actions,'a',turnId);
  const expedite=()=>actions.get('expedite_shopping_gift')[1]({onlyPending:true},AbortSignal.timeout(2000),guard);
  assert.equal((await expedite()).status,'ok');
  assert.equal(state.messages.at(-1).shopOrderId,'future');
  assert.equal((await expedite()).status,'unavailable');
  assert.equal(state.messages.length,2);
});

test('garden receipt confirms the saved daily reward as well as the turn',async()=>{
  const now=Date.parse('2026-06-01T12:00Z'),plant={species:'lemon',started:now-1000,slot:0,health:80,care:2,done:''};
  const state={couples:{a:{acceptedAt:1,garden:{active:plant}}}};
  const ctx={state,saveVersion:1,document:{hidden:false},Date:class extends Date{static now(){return now;}},
    structuredClone,localDay:date=>date.toISOString().slice(0,10),
    commitAppToolFields:async fields=>{ctx.saved=structuredClone(fields.couples.a);},
    savedCouple:()=>ctx.saved};
  runInNewContext(fragment('async function commitPrivateAction(','const appToolReads=')+
    fragment('const gardenTasks=','const gardenText=')+fragment('function tendGarden(','function gardenArt(')+
    fragment('function gardenDailyTasks(','function readGardenTasks(')+fragment('function recordGardenCare(','function gardenPlant('),ctx);
  const daily=ctx.gardenDailyTasks(now).find(item=>item.task!=='prune');
  for(let i=0;i<64&&ctx.gardenNeed(plant)!==daily.task;i++)plant.started--;
  assert.equal(ctx.gardenNeed(plant),daily.task);
  state.couples.a.garden.careHistory=Array.from({length:daily.goal-1},()=>({task:daily.task,at:now-1000,who:'user'}));
  const guard=()=>{};
  guard.gardenTurn=randomUUID();
  const tend=()=>ctx.commitPrivateAction('a','tend_shared_plant',{task:daily.task},guard);
  assert.equal((await tend()).care,4);
  ctx.savedCouple=()=>{ctx.saved.garden.active.care--;return ctx.saved;};
  await assert.rejects(tend(),/tool_state_conflict/);
});

test('confirmed page tools preserve sparse account settings and the original post',async t=>{
  const root=await mkdtemp(join(tmpdir(),'web-tools-'));
  let app,browser,channel,turn;
  t.after(async()=>{
    turn?.close();
    try{await channel?.close();}finally{
      await browser?.close();
      await app?.close();
      await rm(root,{recursive:true,force:true,maxRetries:4});
    }
  });
  const post={id:randomUUID(),text:'原文 🌿',visibility:'public',createdAt:Date.now(),comments:[]};
  const target=await account(root,{roles:[{id:'a',name:'Synthetic',permissions:{}}],messages:[],
    posts:[post],settings:{behavior4:true}});
  app=target.app;
  const repo=target.authority.repo;
  const settings=()=>repo.apps.read().apps.find(row=>row.id==='settings');
  const original={behavior4:true,accent:'#123456',font:13,interfaceMotion:false};
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:settings()?.revision??0,value:original});
  assert.deepEqual(settings().value,original);
  const grants=repo.appGrants(true);
  for(const scope of ['theme.change','moments.user.reply'])grants.allow('a',scope);
  browser=await chromium.launch();
  const context=await browser.newContext({serviceWorkers:'block'});
  channel=await routeAccount(context,target.socketPath,undefined,source=>source.replace('async function save(avatarUpdate){',`
    globalThis.openTools=async turnId=>{
      go('chat','a');
      await restoreAppToolBinding('a',true);
      const handlers=appToolHandlers('a',appToolBinding,()=>true,turnId);
      globalThis.receiveTool=async event=>{
        const {connectionId,operationId,turnId,attemptId,toolCallId,permissionRevision}=event;
        const value=await handlers.get(event.toolName)(event.arguments,AbortSignal.timeout(8000),event);
        await appToolRequest('/bridge/results','POST',{connectionId,operationId,turnId,attemptId,
          toolCallId,permissionRevision,result:{status:'success',value}});
      };
      await appToolRequest('/bridge/connections','POST',appToolBinding);
    };
    async function save(avatarUpdate){`));
  const page=await context.newPage(),writes=[];
  let turnId;
  page.on('request',request=>{
    if(request.method()==='PUT'&&new URL(request.url()).pathname==='/api/v1/business/page')writes.push(request.postDataJSON());
  });
  const register=BrowserToolBridge.prototype.register;
  t.mock.method(BrowserToolBridge.prototype,'register',function(owner,ref){
    const receipt=register.call(this,owner,ref);
    turn=this.begin(owner,receipt.connectionId,{mcp:true,turnId,attemptId:randomUUID()},new AbortController().signal,async(type,event)=>{
      assert.equal(type,'tool_request');
      assert.equal(event.pageReceipt,true);
      await page.evaluate(packet=>globalThis.receiveTool(packet),event);
      assert.equal(writes.at(-1).toolOperation,event.operationId);
    });
    return receipt;
  });
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.evaluate(id=>globalThis.openTools(id),turnId=randomUUID());
  const {comments,...body}=repo.social.read().moments[0].payload;
  assert.deepEqual(comments,[]);
  const run=async(name,args)=>{
    await oncePhoneDialog(page,dialog=>dialog.accept());
    const [result]=await turn.resolve([{name,callId:randomUUID(),arguments:args}]);
    assert.equal(result.value.status,'ok');
  };
  await run('draft_user_reply',{text:'回复 🌱'});
  const changes=writes.at(-1).changes;
  assert.ok(changes.every(change=>change.type==='moment'&&change.body.id===post.id));
  assert.equal(changes.at(-1).body.action,'comment');
  assert.equal(changes.at(-1).body.value.text,'回复 🌱');
  assert.ok(changes.length===1||changes.length===2&&changes[0].body.action==='save');
  if(changes.length===2)assert.deepEqual(changes[0].body.value,body);
  const saved=repo.social.read().moments[0].payload;
  assert.deepEqual(saved,{...body,comments:[{id:changes.at(-1).body.commentId,text:'回复 🌱'}]});
  // A concurrent settings change must survive the theme approval in this older tab.
  const concurrent={...original,accent:'#456789',systemFont:'sans'};
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:settings().revision,value:concurrent});
  assert.deepEqual(settings().value,concurrent);
  await run('change_chat_theme',{theme:'lilac'});
  assert.deepEqual(settings().value,{...concurrent,background:'浅紫色'});
  turn.close();
  await page.evaluate(id=>globalThis.openTools(id),turnId=randomUUID());
  const changed={...concurrent,background:'默认白色'};
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:settings().revision,value:changed});
  const count=writes.length;
  await assert.rejects(run('change_chat_theme',{theme:'apricot'}),/business_revision_conflict/);
  assert.equal(writes.length,count);
  assert.deepEqual(settings().value,changed);
});
