'use strict';

const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const test=require('node:test');
const {runInNewContext}=require('node:vm');

function factory(name,globals={}){
  const source=readFileSync(require.resolve('../frontend/'+name+'.js'),'utf8');
  return runInNewContext('('+source+')',globals,{filename:'frontend/'+name+'.js'});
}

function fixture(){
  const role={id:'a'};
  const message={role:'a',id:'original',author:'user',text:'One'};
  const state={roles:[role],messages:[message],settings:{language:'en'},user:{identityVersion:1}};
  const initial={raw:state,revision:1};
  let tail=Promise.resolve();
  const store={
    readVersion:()=>initial,
    withSaveLock(work){
      const result=tail.then(work);
      tail=result.catch(()=>{});
      return result;
    },
    commitRaw:async(raw,prior)=>({raw,revision:prior.revision+1})
  };
  const alerts=[];
  const writes=factory('persistence',{window:new EventTarget()})({
    legacyStore:store,legacy:{parseState:raw=>raw,failureKind:()=> 'conflict'},
    phoneDialogs:{alert:text=>alerts.push(text)},syncChatWithdrawals:remote=>withdrawals.syncChatWithdrawals(remote)
  });
  const withdrawals=factory('withdrawals',{document:{querySelector:()=>null}})({
    legacyStore:store,state:writes.fields('','user messages'),pageWrites:writes,route:{page:'home'},
    modelRequestsApi:{},imagesApi:{messageImageScenes:new WeakMap()},sceneRowIds:new WeakMap(),
    chatJobs:new Map(),chatResults:new Map(),chatQuoteDrafts:new Map(),draftQuotes:()=>[],clearMessageAudio(){}
  });
  return {writes,withdrawals,store,initial,state,role,message,alerts};
}

test('views expose only declared archive fields and preserve the original message across a save',async()=>{
  const {writes,role,message}=fixture();
  const chat=writes.fields('roles','messages'),history=writes.fields('messages');
  assert.deepEqual(Object.keys(chat),['roles','messages']);
  assert.equal(Object.isExtensible(chat),false);
  assert.equal(chat.settings,undefined);
  assert.equal(Reflect.set(chat,'settings',{}),false);
  assert.equal(Reflect.set(chat,'roles',[]),false);
  assert.equal(Reflect.set(history,'messages',[]),false);
  assert.equal(Reflect.deleteProperty(chat,'messages'),false);
  assert.equal(chat.roles[0],role);
  assert.equal(history.messages[0],message);
  chat.messages=[...chat.messages,{role:'a',id:'second',author:'char',text:'Two'}];
  assert.equal(await writes.save(),true);
  assert.equal(history.messages,chat.messages);
  assert.equal(history.messages[0],message);
  assert.equal(writes.outstandingSaves,0);
  assert.equal(Reflect.set(writes,'outstandingSaves',42),false);
  assert.equal(Reflect.set(writes,'saveVersion',{}),false);
});

test('re-rendering after a role switch keeps the original message and its archive index',()=>{
  const {writes,message}=fixture();
  const chat=writes.fields('roles','messages');
  chat.roles.push({id:'b'});
  const route=factory('route')({state:writes.fields('roles')});
  const other={...message,role:'b',text:'Other role'};
  chat.messages=[other,message];
  const conversation=factory('conversation')({state:writes.fields('messages shopping callHistory')});
  const seen=[];
  const {renderBubble}=factory('bubbles',{document:new EventTarget()})({
    state:writes.fields('messages couples settings'),systemLocale:()=> 'en',systemText:String,
    esc:String,messageQuotes:()=>'',chatDeliveryStatus:()=>'',displayChatMessage(row){seen.push(row);return row;}
  });
  const {chatTimeline}=factory('chat-history')({state:writes.fields('messages'),
    visibleInChat:conversation.visibleInChat,role:route.role,notesEntries:()=>[],renderBubble});
  for(const [id,index] of [['a',1],['b',0],['a',1]]){
    route.roleId=id;
    const html=chatTimeline(route.roleId);
    assert.match(html,new RegExp('data-bubble="'+index+'"'));
    assert.equal(seen.at(-1),chat.messages[index]);
    assert.equal(conversation.modelConversation(id)[0],seen.at(-1));
  }
  assert.deepEqual(seen,[message,other,message]);
  assert.equal(seen[0],message);
  assert.equal(seen[2],message);
});

test('a failed staged edit cannot leak into a retry or change the committed revision',async()=>{
  const {store,writes,initial,state,message,alerts}=fixture();
  const commit=store.commitRaw;
  store.commitRaw=async()=>{throw Error('unconfirmed');};
  assert.equal(await writes.saveState({manualEdit:()=>({settings:{language:'fr'}})}),false);
  assert.equal(state.settings.language,'en');
  assert.equal(writes.saveVersion,initial);
  assert.equal(writes.pendingStateSave,true);
  assert.equal(writes.outstandingSaves,0);
  assert.equal(alerts.length,1);
  let refreshes=0;
  store.dailyRefresh=async()=>{refreshes++;return initial;};
  await writes.refreshDaily(()=>assert.fail('unexpected refresh'));
  assert.equal(refreshes,0);
  store.commitRaw=commit;
  assert.equal(await writes.save(),true);
  assert.equal(writes.pendingStateSave,false);
  assert.equal(JSON.parse(writes.saveVersion.raw).settings.language,'en');
  assert.equal(state.messages[0],message);
});

test('a queued write prevents a stale daily refresh and advances the revision exactly once',async()=>{
  const {store,writes,initial,role,message}=fixture();
  const started=Promise.withResolvers(),resume=Promise.withResolvers();
  store.dailyRefresh=async(version,state,canApply)=>{
    assert.equal(version,initial);
    assert.equal(state.roles[0],role);
    assert.equal(canApply(),true);
    started.resolve();
    await resume.promise;
    assert.equal(canApply(),false);
    throw Error('conflict');
  };
  const stale=writes.refreshDaily(()=>assert.fail('stale refresh'));
  await started.promise;
  const save=writes.save();
  resume.resolve();
  await assert.rejects(stale,/conflict/);
  assert.equal(await save,true);
  assert.equal(writes.saveVersion.revision,2);
  const refreshed={revision:3};
  store.dailyRefresh=async prior=>{
    assert.equal(prior.revision,2);
    return refreshed;
  };
  let changed=0;
  await writes.refreshDaily(()=>{assert.equal(writes.saveVersion,refreshed);changed++;});
  store.dailyRefresh=async prior=>prior;
  await writes.refreshDaily(()=>changed++);
  assert.equal(changed,1);
  assert.equal(writes.fields('messages').messages[0],message);
});

test('withdrawal replaces only the matching message and uses the latest revision for the next save',async()=>{
  const {writes,withdrawals,state,store,message,initial}=fixture();
  const other={role:'b',id:'withdraw',author:'user',text:'Other role'};
  const target={...other,role:'a',text:'Withdrawn'};
  state.messages.push(target,other);
  const version={revision:5},notice={role:'a',id:'withdraw',author:'user',revoked:true,text:''};
  store.chatWithdrawals=async(expected,remote,identityVersion)=>{
    assert.equal(identityVersion,1);
    if(!remote)return;
    assert.equal(expected,initial);
    return {version,withdrawals:[notice]};
  };
  const history=writes.fields('messages');
  await store.withSaveLock(()=>withdrawals.syncChatWithdrawals(true));
  assert.equal(history.messages[0],message);
  assert.equal(history.messages[1],notice);
  assert.equal(history.messages[2],other);
  assert.equal(writes.saveVersion,version);
  assert.equal(await writes.save(),true);
  assert.equal(writes.saveVersion.revision,6);
});
