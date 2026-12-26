import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {AppToolPolicy} from '../dist/core/app-tool-policy.js';
import {BrowserToolBridge} from '../dist/core/browser-tool-bridge.js';
import {encodeRecord} from '../dist/business/library-import.js';

const event={date:'2032-03-29',time:'09:00',title:'约定 · 原文',repeat:'never',note:''};
const initial={species:'lemon',health:70,care:1,slot:1,done:''};

for(const mode of ['absent','wrong amount','old','withdrawn','already_recorded','saved'])test('wallet gift · '+mode,async t=>{
  const {send,turnId,repo}=fixture(t,['wallet.gift']);
  const id='char-gift:a:'+turnId,note='甜点',cents=350,message=randomUUID();
  function save(){
    repo.apps.apply(randomUUID(),{action:'ledger',revision:0,value:{id:'transfer:'+id,kind:'transfer',cents,createdAt:1},
      messages:[{role:'a',id:message,value:{author:'char',kind:'transfer',text:'礼物',transferNote:note,transferId:id,transferCents:cents}}]});
  }
  const status=mode==='already_recorded'?mode:'ok';
  if(mode==='old'||mode==='already_recorded')save();
  const result=send('give_user_simulated_money',{cents,note},{status,cents:mode==='wrong amount'?1:cents},()=>{
    if(mode!=='old'&&mode!=='already_recorded'&&mode!=='absent')save();
    if(mode==='withdrawn')repo.db.prepare("UPDATE messages SET deleted=1 WHERE id=?").run(message);
  });
  if(mode==='saved'||mode==='already_recorded')assert.equal((await result)[0].value.status,status);
  else await assert.rejects(result,{code:'tool_result_invalid'});
});

for(const domain of ['shopping','takeout'])for(const mode of ['absent','old','wrong amount','wrong title','withdrawn','saved'])
  test(domain+' gift · '+mode,async t=>{
    const {send,turnId,repo}=fixture(t,[domain+'.order']);
    const shop=domain==='shopping',id='gift-'+turnId,message=randomUUID(),title=shop?'杯子':'无糖豆浆',cents=1000;
    const save=()=>repo.apps.apply(randomUUID(),{action:'checkout',role:'a',domain,id,walletRevision:0,
      value:{id,roleId:'a',recipientId:'user',payment:'character',createdAt:10,...(shop?
        {lines:[{id:'mug',title,cents,qty:1}],arrivesAt:20}:{total:10,status:'delivering',deliverAt:20,items:[{name:title,quantity:1,price:5}]})},
      messages:[{id:message,role:'a',value:{author:'char',text:'gift',[shop?'shopOrderId':'deliveryOrderId']:id}}]});
    if(mode==='old')save();
    const result=send('place_'+domain+'_order',shop?{product:'mug'}:{dish:'soy-milk'},
      {status:'ok',orderId:id,title:mode==='wrong title'?'other':title,cents:mode==='wrong amount'?1:cents},()=>{
        if(mode!=='old'&&mode!=='absent')save();
        if(mode==='withdrawn')repo.db.prepare("UPDATE messages SET payload=json_set(payload,'$.revoked',1) WHERE id=?").run(message);
      });
    if(mode==='saved')assert.equal((await result)[0].value.status,'ok');
    else await assert.rejects(result,{code:'tool_result_invalid'});
  });
function fixture(t,permissions=[]){
  const repo=new ProfileRepository(':memory:');
  t.after(()=>repo.close());
  const grants=repo.appGrants(true);
  repo.db.prepare("INSERT INTO imports(digest,summary,apps_summary,life_summary,social_summary,conversation_summary) VALUES('mock','{}','{}','{}','{}','{}')").run();
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:0,value:{behavior4:true}});
  for(const role of ['a','b'])repo.save('char',role,0,{name:role},randomUUID(),randomUUID());
  for(const permission of ['calendar.read','garden.read',...permissions])grants.allow('a',permission);
  const policy=new AppToolPolicy(Date.now,false,undefined,undefined,grants);
  const owner={id:'test',expiresAt:Date.now()+60000};
  const {reference}=policy.resume(owner,randomUUID(),'a');
  const bridge=new BrowserToolBridge(policy);
  const {connectionId}=bridge.register(owner,reference);
  const turnId=randomUUID(),attemptId=randomUUID();
  const send=async(name,args,value,commit)=>{
    const active=bridge.begin(owner,connectionId,{turnId,attemptId,mcp:true},new AbortController().signal,async(type,operation)=>{
      assert.equal(type,'tool_request');
      commit?.(operation);
      await bridge.accept(owner,{...operation,result:{status:'success',value}});
      assert.throws(()=>bridge.accept(owner,{...operation,result:{status:'success',value}}),{code:'tool_result_invalid'});
    });
    try{return await active.resolve([{name,arguments:args,callId:'test'}]);}
    finally{active.close();}
  };
  const eventId=randomUUID();
  const saveEvent=(role,payload=event)=>repo.life.fromPage(randomUUID(),[
    {domain:'calendar',action:'save',role,id:eventId,expectedRevision:0,payload}]);
  const calendar=commit=>send('create_calendar_event',{title:event.title,date:event.date,time:event.time,utcOffsetMinutes:0},
    {status:'ok',eventId},commit);
  const garden=(garden,expectedRevision=1)=>repo.social.saveRecord(randomUUID(),{
    domain:'couple',role:'a',id:'a',expectedRevision,value:{acceptedAt:1,garden}});
  return {saveEvent,calendar,send,garden,turnId,repo};
}

for(const mode of ['absent','old turn','changed','saved']){
  test('couple question · '+mode,async t=>{
    const {send,garden,turnId,repo}=fixture(t);
    garden({},0);
    const question='下雨了吗？';
    const result=send('couple_question',{question},{status:'ok'},()=>{
      if(mode!=='absent')repo.social.saveRecord(randomUUID(),{domain:'couple',role:'a',id:'a',expectedRevision:1,
        value:{invitation:{kind:'answer',sourceTurn:mode==='old turn'?randomUUID():turnId,question:mode==='changed'?'other':question}}});
    });
    if(mode==='saved')assert.equal((await result)[0].value.status,'ok');
    else await assert.rejects(result,{code:'tool_result_invalid'});
  });
  test('harvest comment · '+mode,async t=>{
    const {send,garden,turnId}=fixture(t);
    const lemon={count:2,harvest:1},comment='新鲜 🍋';
    garden({journal:{lemon}},0);
    const turn=mode==='old turn'?randomUUID():turnId;
    const result=send('comment_garden_harvest',{species:'lemon',comment},{status:'ok'},()=>{
      if(mode!=='absent')garden({journal:{lemon:{...lemon,charNote:mode==='changed'?'other':comment}},agentTurns:[turn],lastAgentTurn:turn});
    });
    if(mode==='saved')assert.equal((await result)[0].value.status,'ok');
    else await assert.rejects(result,{code:'tool_result_invalid'});
  });
}

for(const mode of ['absent','old turn','revoked','changed','saved'])test('keepsake · '+mode,async t=>{
  const {send,garden,turnId,repo}=fixture(t);
  garden({},0);
  const id=randomUUID(),text='原话 🌿',comment='纪念';
  repo.db.prepare("INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload) VALUES(?,'a',1,1,'user',?,?)")
    .run(id,mode==='old turn'?randomUUID():turnId,JSON.stringify({text}));
  const result=send('keep_message',{comment},{status:'ok'},()=>{
    if(mode!=='absent')repo.social.saveRecord(randomUUID(),{domain:'keepsake',role:'a',id,expectedRevision:0,
      value:{id,text:mode==='changed'?'other':text,by:'char',charNote:comment}});
    if(mode==='revoked')repo.db.prepare("UPDATE messages SET payload='{\"revoked\":true}' WHERE id=?").run(id);
  });
  if(mode==='saved')assert.equal((await result)[0].value.status,'ok');
  else await assert.rejects(result,{code:'tool_result_invalid'});
});

for(const mode of ['absent','old turn','other role','anchor','saved','already_recorded'])test('reading bubble · '+mode,async t=>{
  const {send,turnId,repo:{db}}=fixture(t,['book.annotate']);
  const text='一条气泡',title='书名';
  db.prepare("INSERT INTO books(id,revision,ordinal,payload) VALUES('b',1,1,?)").run(encodeRecord({title}));
  db.exec("INSERT INTO media_objects VALUES('m',printf('%064d',1),'text/plain',42); INSERT INTO book_versions VALUES('b','v','m',21)");
  db.prepare("INSERT INTO reading_states(book_id,version_id,char_id,payload) VALUES('b','v','a',?)").run(encodeRecord({anchor:7}));
  const save=()=>db.prepare("INSERT INTO reading_discussions VALUES('b',1,?)").run(encodeRecord({
    operation:'char-bubble:'+(mode==='old turn'?randomUUID():turnId),answer:text,question:'',
    charId:mode==='other role'?'b':'a',anchor:mode==='anchor'?8:7}));
  if(mode==='already_recorded')save();
  const status=mode==='already_recorded'?mode:'ok';
  const result=send('leave_reading_bubble',{text},{status,title},()=>{
    if(mode!=='absent'&&status==='ok')save();
  });
  if(mode==='saved'||mode==='already_recorded')assert.equal((await result)[0].value.status,status);
  else await assert.rejects(result,{code:'tool_result_invalid'});
});

for(const [task,before,after] of [
  ['plant_lemon',{}, {active:{...initial,care:0}}],
  ['prune',{active:initial},{active:{...initial,careSlots:{prune:1}}}],
  ['harvest',{active:{...initial,care:8}},{journal:{lemon:{count:1}}}]
])test('committed garden action · '+task,async t=>{
  const {send,garden,turnId}=fixture(t);
  garden(before,0);
  const result=await send('manage_shared_garden',{task},{status:'ok',task},
    ()=>garden({...after,agentTurns:[turnId],lastAgentTurn:turnId}));
  assert.deepEqual(result,[{callId:'test',value:{status:'ok',task}}]);
});

for(const mode of ['absent','different role','different event','prior event','saved'])test('calendar receipt · '+mode,async t=>{
  const {calendar,saveEvent}=fixture(t);
  if(mode==='prior event')saveEvent('a');
  const result=calendar(()=>{
    if(mode==='different role')saveEvent('b');
    if(mode==='different event')saveEvent('a',{...event,title:'other'});
    if(mode==='saved')saveEvent('a');
  });
  if(mode==='saved')assert.equal((await result)[0].value.status,'ok');
  else await assert.rejects(result,{code:'tool_result_invalid'});
});
for(const task of ['water','leave_note'])for(const mode of ['absent','different turn','different effect','saved'])
  test(task+' receipt · '+mode,async t=>{
    const {send,garden,turnId}=fixture(t);
    garden({active:initial},0);
    const actor=mode==='different turn'?randomUUID():turnId;
    const message='保留原文🌿',care=task==='water';
    const result=send(care?'tend_shared_plant':'manage_shared_garden',{task,message},
      {status:'ok',task,...(care&&{health:75,care:2})},()=>{
        if(mode==='absent')return;
        const active={...initial,note:{task:care?task:'note',at:1,text:mode==='different effect'?'other':message}};
        if(care)Object.assign(active,{health:75,care:2,done:'char',careSlots:{water:1}});
        garden({active,agentTurns:[actor],lastAgentTurn:actor});
      });
    if(mode==='saved')assert.equal((await result)[0].value.status,'ok');
    else await assert.rejects(result,{code:'tool_result_invalid'});
  });
