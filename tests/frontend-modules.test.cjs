'use strict';

const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const test=require('node:test');

function factory(name,entry){
  const page={crypto};
  const filename=require.resolve('../frontend/'+name+'.js');
  runInNewContext(readFileSync(filename,'utf8'),page,{filename});
  return page[entry];
}

test('calendar owns month, source, retry and one successful return for a double submit',async()=>{
  const source={id:'m',role:'a',text:'Original'},other={...source,role:'b'};
  const state={roles:[],events:[],messages:[other,source]};
  const route=factory('route','createRoute')({state});
  route.page='app';
  route.appName='日历';
  const localDay=d=>d?[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'):'2026-01-18';
  const pending=Promise.withResolvers();
  const visits=[];
  let viewed,renders=0,attempts=0;
  const calendar=factory('calendar','createCalendar')({
    state,route,localDay,discardParent:route.discardParent,
    systemLocale:()=>'zh-CN',systemText:String,headingAction:String,heading:String,esc:String,
    field:(_label,key,value)=>key+'='+value,voiceAddressText:String,uuid:()=>'event',
    render(){renders++;},
    go(page){route.historyStack.push({page:route.page,appName:route.appName});route.page=page;visits.push(page);},
    openPage(page){route.page=page;visits.push(page);},
    showChatSource(row){viewed=row;},
    async saveState({manualEdit,onRejected}){
      if(++attempts===1){onRejected();return false;}
      await pending.promise;
      Object.assign(state,manualEdit());
      return true;
    }
  });
  calendar.clickCalendar(null,{dataset:{calendarMonth:'1'}});
  assert.match(calendar.calendarScreen(),/<h2>2026-02-01<\/h2>/);
  calendar.clickCalendar(null,{dataset:{calendarDay:'2026-02-19'}});
  assert.match(calendar.calendarScreen(),/<h2>2026-02-19<\/h2>/);
  assert.equal(renders,2);
  assert.equal(attempts,0);
  calendar.newCalendarEvent(source);
  calendar.clickCalendar(null,{dataset:{}},'calendarSource');
  assert.equal(viewed,source);
  const button={disabled:false};
  const form={id:'calendarForm',isConnected:true,dataset:{},querySelectorAll:()=>[button]};
  const data=new Map(Object.entries({title:'Test',date:'2026-02-19',role:'a',time:'12:00',note:'Note',repeat:'monthly'}));
  await calendar.submitEvent(form,data);
  assert.equal(route.page,'calendarEvent');
  assert.match(calendar.eventScreen(),/note=Original/);
  assert.equal(button.disabled,false);
  assert.equal(state.events.length,0);
  const save=calendar.submitEvent(form,data);
  await calendar.submitEvent(form,data);
  assert.equal(button.disabled,true);
  assert.equal(attempts,2);
  pending.resolve();
  await save;
  assert.deepEqual(visits,['calendarEvent','app']);
  assert.equal(route.historyStack.length,0);
  assert.equal(state.events.length,1);
  assert.equal(state.events[0].source.id,source.id);
  assert.equal(state.events[0].source.role,source.role);
  assert.equal(calendar.calendarEntries('2026-03').at(-1).date,'2026-03-19');
});

test('foreground memory binds only existing roles, including a real role named demo',async()=>{
  const state={roles:[]},calls=[];
  const route=factory('route','createRoute')({state});
  const pending=Promise.withResolvers();
  const api=factory('memory-binding','createMemoryBinding')({
    live:true,route,reset(){},findRole:id=>state.roles.find(r=>r.id===id),
    modelClient:()=>({memoryRequest(_method,body){
      calls.push(body.role);
      return calls.length===1?pending.promise:Promise.resolve('fresh');
    }})
  });
  api.selectMemoryRole(route.roleId);
  state.roles.push({id:'a'},{id:'b'});
  api.selectMemoryRole(route.roleId,true);
  assert.deepEqual(calls,[]);
  await assert.rejects(api.binding('missing'),/memory_stale/);
  state.roles.push({id:'demo'});
  const late=api.binding('demo');
  state.roles.pop();
  pending.resolve('old');
  await assert.rejects(late,/memory_stale/);
  await assert.rejects(api.binding('demo'),/memory_stale/);
  state.roles.push({id:'demo'});
  assert.equal(await api.binding('demo'),'fresh');
  assert.deepEqual(calls,['demo','demo']);
});

test('memory ignores late foreground grants, keeps separate background channels and renews after denial',async()=>{
  const requests=[],resets=[];
  const roles={a:{},b:{}},route={roleId:'a'};
  const binding=factory('memory-binding','createMemoryBinding')({
    live:true,route,reset:id=>resets.push(id),findRole:id=>roles[id],
    modelClient:()=>({memoryRequest(method,body){
      assert.equal(method,'bind');
      const request=Promise.withResolvers();
      requests.push({...request,...body});
      return request.promise;
    }})
  });
  const first=binding.binding('a');
  binding.selectMemoryRole('a');
  assert.equal(requests.length,1);
  route.roleId='b';
  const current=binding.binding('b');
  requests[1].resolve('b1');
  assert.equal(await current,'b1');
  requests[0].resolve('a1');
  await assert.rejects(first,/memory_stale/);
  for(const scope of ['share','share','other']){
    const share=binding.binding('a',true,scope);
    requests.at(-1).resolve(scope);
    assert.equal(await share,scope);
    assert.equal(await binding.binding('b'),'b1');
  }
  assert.deepEqual(resets,[undefined,'a']);
  assert.deepEqual(requests.map(r=>r.order),[1,2,3,4,5]);
  assert.equal(requests[0].channel,requests[1].channel);
  assert.notEqual(requests[1].channel,requests[2].channel);
  assert.equal(requests[2].channel,requests[3].channel);
  assert.notEqual(requests[3].channel,requests[4].channel);
  binding.invalidate();
  const denied=binding.binding('b');
  requests[5].reject(Error('memory_forbidden'));
  await assert.rejects(denied,/memory_forbidden/);
  const retry=binding.binding('b');
  requests[6].resolve('b2');
  assert.equal(await retry,'b2');
});

test('memory navigation invalidates only saved screens and preserves the parent role',()=>{
  const route=factory('route','createRoute')({state:{roles:[{id:'a'},{id:'b'}]}});
  route.roleId='a';
  route.page='memory';
  const selected={id:'one'};
  route.memoryHistory.push(selected);
  route.roleId='b';
  route.memoryHistory.push({id:'two'});
  route.discardParent('feed');
  assert.equal(route.memoryHistory.parent().id,'two');
  route.discardParent('memory');
  assert.equal(route.memoryHistory.parent(),selected);
  route.memoryHistory.invalidate();
  assert.equal(route.memoryHistory.parent(),undefined);
  assert.equal(route.historyStack.length,1);
  assert.equal(route.historyStack[0].roleId,'a');
  assert.equal(route.role().id,'b');
});

test('a failed replacement restores original message, reaction and insight references across roles',async()=>{
  const original={id:'1',role:'a',author:'char',text:'Original',createdAt:1};
  const other={...original,role:'b'};
  const message={id:'source',role:'a',author:'user',aiReaction:'before'};
  const insights={wish:'before'},char={id:'a',chatInsights:insights};
  const state={messages:[message,original,other],settings:{behavior8:true}};
  let writes=0;
  const stage=factory('reply-draft','createReplyDraft')({
    mergeChatInsights:factory('task-recovery','createTaskRecovery')({}).mergeChatInsights,
    state,savedReactions:()=>['after'],applyChatQuotes(){},attachListeningChoice(){},attachToysInvitation(){},
    hasForegroundTools:()=>false,save(){writes++;return false;},
    clearMessageAudio(){assert.fail('discarded original audio before confirmation');}
  });
  const reply={bubbles:['Replacement'],reaction:'after',insights:{wish:'after'}};
  const job={message,siblings:[original],controller:new AbortController()};
  const draft=stage({id:'a',char,job,body:{},allowReaction:true,media:[],lastVisible:true,
    result:{reply,turnId:'turn',attemptId:'attempt'},withdrawing:[]});
  assert.equal(state.messages[1],draft.replies[0]);
  assert.equal(state.messages[2],other);
  assert.equal(state.messages[1].createdAt,1);
  assert.equal(message.aiReaction,'after');
  assert.equal(char.chatInsights.wish,'after');
  assert.equal(await draft.save(),false);
  draft.rollback();
  assert.equal(writes,1);
  assert.equal(state.messages.length,3);
  assert.equal(state.messages[0],message);
  assert.equal(state.messages[1],original);
  assert.equal(state.messages[2],other);
  assert.equal(char.chatInsights,insights);
  assert.equal(message.aiReaction,'before');
});

test('a failed private reply rolls back its own board note, preserving another role and later withdrawal',async()=>{
  const a={id:'a',name:'A'},b={id:'b',name:'B'},message={id:'m',role:'a',author:'user'};
  const previous={id:'old',role:'b',text:'prior'},incoming={id:'new',role:'b',text:'concurrent'};
  const state={roles:[a,b],settings:{},messages:[message,previous],desktopNotes:[]};
  const desktopNotesApi=factory('desktop-notes','createDesktopNotes')({
    state,accountMode:true,desktopChar:()=>a,name:r=>r.name,uuid:()=> 'local-note',localDay:()=> '2026-12-29'
  });
  const pending=Promise.withResolvers();
  const stage=factory('reply-draft','createReplyDraft')({
    mergeChatInsights:factory('task-recovery','createTaskRecovery')({}).mergeChatInsights,
    state,desktopNotesApi,applyChatQuotes(){},attachListeningChoice(){},attachToysInvitation(){},
    hasForegroundTools:()=>false,save:()=>pending.promise
  });
  const job={message,siblings:[],controller:new AbortController()};
  const draft=stage({id:'a',char:a,job,body:{board:true},media:[],lastVisible:true,
    result:{reply:{bubbles:['Reply'],desktopNote:'Notice'},turnId:'t',attemptId:'attempt'},withdrawing:[]});
  assert.equal(state.desktopNotes[0].sourceTurn,'t');
  const saving=draft.save();
  const withdrawn={...previous,text:'',revoked:true},otherNote={id:'new-note',sourceTurn:'later'};
  state.messages[1]=withdrawn;
  state.messages.push(incoming);
  state.desktopNotes=[otherNote,...state.desktopNotes];
  pending.resolve(false);
  assert.equal(await saving,false);
  draft.rollback();
  assert.deepEqual([...state.messages],[message,withdrawn,incoming]);
  assert.deepEqual([...state.desktopNotes],[otherNote]);
});

test('undoing a private note preserves an in-place edit to a previous board entry',()=>{
  const state={desktopNotes:[{id:'previous',text:'Before'}]};
  const notes=factory('desktop-notes','createDesktopNotes')({
    state,accountMode:true,desktopChar:()=>({id:'a'}),name:()=> 'A',uuid:()=> 'staged',localDay:()=> '2026-12-29'
  });
  const undo=notes.post('a','turn','Notice');
  const edited={id:'previous',text:'Edited'};
  state.desktopNotes[1]=edited;
  undo();
  assert.deepEqual([...state.desktopNotes],[edited]);
});

test('building memory HTML never fetches a view, remounts share one read and leaving cancels the section',async()=>{
  const calls=[];
  const route={page:'memory',roleId:'a'};
  const view=Object.assign(new EventTarget(),{scrollTop:17,querySelector:()=>null});
  const client={memoryEnabled:true,memoryRequest(method,payload,signal){
    if(method==='bind')return Promise.resolve({role:payload.role});
    const read=Promise.withResolvers();
    calls.push({signal,read,operation:payload.operation});
    return read.promise;
  }};
  const page={crypto,clearTimeout,AbortController,DOMException,SnowPhoneModelClient:client};
  for(const part of ['binding','network','account','catalog','letters','settings','preview']){
    const filename=require.resolve('../frontend/memory-'+part+'.js');
    runInNewContext(readFileSync(filename,'utf8'),page,{filename});
  }
  const memory=page.createMemoryPreview({
    route,view,memoryHistory:{invalidate(){}},modelClient:()=>client,findRole:id=>({id}),
    systemLocale:()=>'en',esc:String,headingAction:String,uiIcon:String,openPage(){},go(){},
    render(){assert.fail('detached view was redrawn');}
  });
  memory.select('a');
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  assert.match(memory.pageHTML(),/Loading/);
  assert.match(memory.pageHTML(),/Loading/);
  await flush();
  assert.equal(calls.length,0);
  memory.mount();
  memory.mount();
  await flush();
  assert.equal(calls.length,1);
  assert.equal(calls[0].operation.summary,true);
  const previous=memory.leave();
  route.page='chat';
  calls[0].read.resolve({online:true,summary:{count:2,anchors:1}});
  await flush();
  assert.equal(previous.scroll,17);
  memory.open('library');
  route.page='memory';
  memory.pageHTML();
  memory.mount();
  await flush();
  assert.equal(calls.length,2);
  assert.equal(calls[1].signal.aborted,false);
  memory.leave();
  assert.equal(calls[1].signal.aborted,true);
  route.roleId='b';
  memory.select('b');
  calls[1].read.resolve({items:[]});
  await flush();
  assert.equal(view.innerHTML,undefined);
});
