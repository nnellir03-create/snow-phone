import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';

test('account bridge separates refusal from a role change without sending exception text',async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.route('http://127.0.0.1:8765/',route=>route.fulfill({contentType:'text/html',body:'<body></body>'}));
  await page.goto('http://127.0.0.1:8765/');
  for(const file of ['ai/core-client','frontend/app-reads'])
    await page.addScriptTag({path:fileURLToPath(new URL('../../'+file+'.js',import.meta.url))});
  const results=await page.evaluate(async()=>{
    const results=[],client=globalThis.SnowPhoneModelClient;
    client.accountTools=true;
    const body={turnId:'t',attemptId:'a'},encoder=new TextEncoder();
    let owner,active;
    globalThis.fetch=async(path,options)=>{
      if(path.endsWith('/private-chat'))return new Response(new ReadableStream({start(controller){
        active=controller;
        const packet={...body,connectionId:'c',permissionRevision:1,toolName:'read_notes',toolCallId:'call',
          operationId:'op',arguments:{},deadline:Date.now()+8000};
        controller.enqueue(encoder.encode('event: tool_request\ndata: '+JSON.stringify(packet)+'\n\n'));
      }}));
      if(path.endsWith('/results')){
        results.push(JSON.parse(options.body).result);
        active.enqueue(encoder.encode('event: done\ndata: {}\n\n'));
        active.close();
      }
      return Response.json({csrf:'test',connectionId:'c'});
    };
    for(const outcome of ['decline','switch','fail']){
      owner={};
      const {approvePrivateAction}=globalThis.createAppReads({name:()=>'Test',role:()=>owner,hasForegroundTools:()=>true,
        route:{page:'chat',roleId:'a'},phoneDialogs:{confirm(){
          if(outcome==='fail')throw Error('fixture-private-text');
          if(outcome==='switch')owner={};
          return outcome!=='decline';
        }}});
      await client.privateChatWithTools(body,{revision:1,roleRef:'a'},AbortSignal.timeout(9000),
        new Map([['read_notes',()=>approvePrivateAction('a','test')]]));
    }
    return results;
  });
  assert.deepEqual(results,['tool_declined','tool_state_conflict','tool_failed'].map(code=>({status:'failure',code})));
});

test('confirmed recovery restores feedback once and cannot replace a newer turn',async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.route('https://recovery.invalid/',route=>route.fulfill({contentType:'text/html',body:'<body></body>'}));
  await page.goto('https://recovery.invalid/');
  for(const file of ['ai/core-client','frontend/turn-actions','frontend/task-recovery'])
    await page.addScriptTag({path:fileURLToPath(new URL('../../'+file+'.js',import.meta.url))});
  const result=await page.evaluate(async()=>{
    const source={role:'r',author:'user',turnId:'t',id:'m',text:'synthetic'};
    const state={roles:[{id:'r'}],messages:[source,{role:'r',author:'char',turnId:'t',attemptId:'a',text:'reply'}]};
    const chatResults=new Map();
    const {agentNotice}=globalThis.createTurnActions({voiceAddressText:cn=>cn});
    const {taskTextHash,recoverAccountTask}=globalThis.createTaskRecovery({
      legacyStore:{withConfirmedPage:run=>run(state)},state,route:{page:'home'},pending:new Set(),
      chatResults,chatResult:key=>chatResults.get(key),rememberChatFailure(){},agentNotice,
      modelClient:()=>({readTaskResult:globalThis.SnowPhoneModelClient.readTaskResult}),uuid:()=>crypto.randomUUID()
    });
    const context={role:'r',turnId:'t',attemptId:'a',sourceId:'m',textHash:await taskTextHash(source.text)};
    const task={path:'/api/v1/b2/private-chat',context,status:200,type:'application/json',
      body:JSON.stringify({turnId:'t',attemptId:'a',reply:{bubbles:['reply']},agentState:{steps:[],reason:'page_end'}})};
    const first=await recoverAccountTask(task),duplicate=await recoverAccountTask(task);
    const notice=chatResults.get('r')?.notice;
    state.messages.push({...source,id:'new',turnId:'new'});
    chatResults.set('r',{message:state.messages.at(-1),notice:'newer'});
    await recoverAccountTask(task);
    return {first,duplicate,notice,current:chatResults.get('r').notice,count:state.messages.length};
  });
  assert.deepEqual(result,{first:true,duplicate:true,notice:'已到最后一页。',current:'newer',count:3});
});

test('Agent feedback preserves partial writes, separates uncertain delivery and resets opt-in with the session',async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  for(const file of ['ai/core-client','frontend/turn-actions','frontend/preferences','frontend/input-events','frontend/characters','frontend/tool-binding']){
    await page.addScriptTag({path:fileURLToPath(new URL('../../'+file+'.js',import.meta.url))});
  }
  const output=await page.evaluate(()=>{
    const state={partial:true,model:'completed',steps:[
      {write:true,state:'completed',tool:'create_signed_note'},
      {write:true,state:'unknown',reason:'receipt_missing',tool:'private-content'},
      {write:true,state:'not_sent',reason:'state_changed'}]};
    let failure;
    try{globalThis.SnowPhoneModelClient.readTaskResult('event: error\ndata: '+JSON.stringify({agentState:state})+'\n\n','text/event-stream');}
    catch(error){failure=error.agentState;}
    return failure;
  });
  assert.equal(output?.partial,true);
  const notices=await page.evaluate(state=>{
    const {agentNotice}=globalThis.createTurnActions({voiceAddressText:cn=>cn});
    return [state,...['no_match','page_end','budget_exhausted','permission_revoked','argument_conflict'].map(reason=>({reason,steps:[]})),
      {model:'not_sent',steps:[]},{model:'unknown',steps:[]}].map(agentNotice);
  },output);
  assert.match(notices[0],/部分完成.*已完成.*未确认.*未发送/);
  assert.doesNotMatch(notices[0],/private-content/);
  assert.equal(new Set(notices).size,8);
  assert.ok(notices.every(Boolean));
  const [blocked,repeated,uncertain]=await page.evaluate(()=>{
    const {agentNotice}=globalThis.createTurnActions({voiceAddressText:cn=>cn});
    return [
      {model:'not_sent',modelRounds:['completed','not_sent'],reason:'permission_revoked'},
      {model:'completed',steps:[{state:'completed',tool:'recall_character_memory',write:false,reason:'already_provided'}]},
      {model:'unknown',modelRounds:['completed','unknown']}
    ].map(state=>agentNotice(state));
  });
  assert.match(blocked,/第1次.*已完成.*第2次.*未发送.*权限/);
  assert.doesNotMatch(blocked,/未确认|账单/);
  assert.match(repeated,/本轮已提供/);
  assert.doesNotMatch(repeated,/未找到/);
  assert.match(uncertain,/第2次.*未确认.*账单/);
  const lookupNotices=await page.evaluate(()=>{
    const {agentNotice}=globalThis.createTurnActions({voiceAddressText:cn=>cn});
    return ['recall_character_memory','get_memory_by_title','query_memory_links'].map(tool=>
      agentNotice({steps:[{tool,state:'failed',reason:'budget_exhausted',limit:'memory_count'}]}));
  });
  for(const [index,label] of ['查询记忆','按标题查询记忆','查询关联记忆'].entries()){
    assert.ok(lookupNotices[index].includes(label),lookupNotices[index]);
    assert.match(lookupNotices[index],/记忆条数上限/);
    assert.doesNotMatch(lookupNotices[index],/未找到/);
  }
  const limits=await page.evaluate(()=>{
    const {agentNotice}=globalThis.createTurnActions({voiceAddressText:cn=>cn});
    return ['memory_count','memory_budget','tool','token','receipt','model'].map(limit=>
      agentNotice({steps:[{state:'completed',write:false,reason:'budget_exhausted',limit}]}));
  });
  assert.equal(new Set(limits).size,6);
  assert.doesNotMatch(limits.join(' '),/已完成/);
  const warnings=await page.evaluate(()=>{
    const {agentNotice,turnStatus}=globalThis.createTurnActions({voiceAddressText:cn=>cn,notesEntries:()=>[]});
    return ['create_calendar_event','create_signed_note'].map(tool=>{
      const agentState={steps:[{tool,write:true,state:'unknown',reason:'receipt_missing'}]};
      return turnStatus({agentState,attempted:new Set([tool]),notices:[agentNotice(agentState)],
        calendarRequested:tool==='create_calendar_event',noteRequested:tool==='create_signed_note',message:{}});
    });
  });
  for(const warning of warnings){
    assert.match(warning,/结果未确认/);
    assert.doesNotMatch(warning,/未写入|未调用/);
  }
  await page.evaluate(()=>{
    globalThis.snowAccount=new AbortController();
    globalThis.createPhoneFonts=()=>({});
    const view=globalThis.document.body;
    const prefs=globalThis.createPreferences({accountMode:true,state:{settings:{}},optionGroups:{replies:[],behavior:[['behavior4','App']]},
      button:(label,target)=>'<button data-go="'+target+'">'+label+'</button>',
      heading:String,systemLocale:()=>'zh',esc:String,infoBubble:()=>'',systemText:String});
    view.innerHTML=prefs.behavior('replies');
    globalThis.createInputEvents({view,changePreference:prefs.changePreference});
    globalThis.enabled=prefs.adaptiveEnabled;
    globalThis.behaviorMenu=()=>prefs.behavior('behavior');
    globalThis.showPermissions=()=>{
      const zh=text=>text,role=()=>({id:'fixture',permissions:{14:true,12:false}});
      const common={accountMode:true,view,role,systemLocale:()=>'zh',esc:String,button:zh,
        state:{settings:{behavior4:false},posts:[]},permissionNames:[['sense.read',14,'现实感知'],['diary.generate',12,'后台写日记']]};
      const tools=globalThis.createToolBinding({...common,voiceAddressText:zh,settingToggle:()=>'<input data-setting="behavior4" type="checkbox">'},{});
      const editor=globalThis.createCharacters({...common,...tools,adaptiveSetting:prefs.adaptiveSetting,
        budgetText:zh,headingAction:zh,menuKey:()=>'',roleMenu:()=>'',avatar:()=>'',field:()=>'',systemText:zh});
      view.innerHTML=editor.profile();
    };
  });
  assert.equal(await page.evaluate(()=>globalThis.enabled()),false);
  assert.match(await page.evaluate(()=>globalThis.behaviorMenu()),/data-go="contacts"/);
  assert.doesNotMatch(await page.evaluate(()=>globalThis.behaviorMenu()),/data-setting="behavior4"/);
  await page.locator('[data-adaptive]').check({timeout:3000});
  assert.equal(await page.evaluate(()=>globalThis.enabled()),true);
  await page.evaluate(()=>globalThis.showPermissions());
  await page.getByText('角色权限',{exact:true}).click({timeout:3000});
  for(const file of ['base','communication','layout'])
    await page.addStyleTag({path:fileURLToPath(new URL('../../frontend/'+file+'.css',import.meta.url))});
  for(const width of [320,390]){
    await page.setViewportSize({width,height:780});
    assert.ok(await page.locator('details[open]').evaluate(panel=>panel.scrollWidth<=panel.clientWidth&&
      panel.getBoundingClientRect().right<=globalThis.innerWidth));
  }
  assert.ok(await page.locator('[data-adaptive]').isChecked());
  assert.ok(await page.locator('[data-permission="14"]').isChecked());
  assert.ok(!await page.locator('[data-permission="12"]').isChecked());
  assert.ok(await page.locator('[data-app-permission="character.schedule.read"]').isDisabled());
  const scopes=await page.locator('[data-app-permission]').evaluateAll(items=>items.map(item=>item.dataset.appPermission));
  assert.equal(new Set(scopes).size,scopes.length);
  await page.locator('[data-adaptive]').uncheck({timeout:3000});
  assert.equal(await page.evaluate(()=>globalThis.enabled()),false);
  await page.locator('[data-adaptive]').check({timeout:3000});
  assert.equal(await page.evaluate(()=>{globalThis.snowAccount.abort();globalThis.snowAccount=new AbortController();return globalThis.enabled();}),false);
});
