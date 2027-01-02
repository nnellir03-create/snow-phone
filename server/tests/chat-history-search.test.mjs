import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import Fastify from 'fastify';
import {ConfigRepository} from '../dist/b2/repository.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';
import {memoryFixture} from './memory-15-fixture.mjs';
import {checkChatReceipt} from '../dist/business/chat-actions.js';
import {createCore} from '../dist/core/app.js';
import {openAccount,origin} from './web-account-fixture.mjs';
import {mock} from './sdk-provider.mjs';
import {historySearch} from '../dist/tools/chat-history.js';

const search='search_chat_history',finish='finish_private_reply';
// The same account capability stays available in both positions. The provider
// answers directly, so availability must not force a lookup or a quote.
const accessCases=[
  '不要看我昨天发给你的那句话','不要看我昨天发给你的那段文字','别忘了不要查聊天记录',
  '停止引用，也不要看我的历史消息','Stop quoting and do not search our chat.',
  '不要引用或使用以前的消息','Do not quote or retrieve my messages.','停止引用和检索聊天记录',
  'Do not quote, search or retrieve our chat history.','Do not quote, read, or search my messages.',
  '不要引用、读取或搜索旧消息','禁止引用，查看和搜索聊天记录',
  '停止引用','停止引用聊天记录','Stop quoting our messages.','别忘了查聊天记录','别忘了搜索以前的消息',
  '可以查聊天记录但不要引用','Search the chat without quoting it.',
  '停止引用我和你的聊天记录','请不要引用今天和昨天的消息','Stop quoting our chats and messages.',
  '不要引用我和你的聊天记录','停止引用你和我说过的话','Do not quote my messages or your messages.',
  'Do not quote, but please search the chat.',
  '禁止引用聊天记录','别引用我说过的话','不要引用过去的消息','Do not quote the chat history',
  '别看我说过的话','不要找了','No chat history','不要聊天记录','别去看我们聊过的内容','别引用也别看旧消息','不要访问记忆',
  '别翻聊天记录','不要搜索旧消息','Do not search our chat history.','严禁搜索聊天记录','嚴禁搜尋聊天記錄',
  '不用谢，别查了','不要用这个杯子。不要看聊天记录','别看电影了，严禁搜索聊天记录','不要用之前的消息',
  '别查','别读了','别再用聊天记录','不要引用，也别查询','不要搜记忆','不许翻旧账','Do not look it up','不要引用，禁止访问历史消息'
].flatMap(text=>[true,false].map(current=>({text,current})));
const requests=['请引用我们分别时说的话','引用上次告别时你说的那句','你还记得我们分别时说过什么吗，帮我查一下','不要引用，只查聊天记录'];
for(const mode of ['openai-compatible','gemini-native','anthropic-native','withdraw','write','revoked','session','one','prior','empty-window','不用谢','别看电影了','不要用这个杯子','mixed',
  '不要引用','别用那个新水壶','别看演出了','quote-only',...requests,...accessCases]){
  const access=typeof mode==='object'?mode:undefined;
  test('account history continuation • '+(access?(access.current?'current ':'prior ')+access.text:mode),async t=>{
    const f=memoryFixture(t,{account:true});
    f.db.exec("INSERT INTO imports (digest,summary,conversation_summary,library_summary) VALUES('test','{}','{}','{}')");
    const old=f.add('Cedar on the hill',{extra:{author:'user'}});
    f.add('Cedar by the sea',{author:'char',extra:{author:'char'}});
    f.add('Cedar private',{role:'B',extra:{author:'user'}});
    f.add(access&&!access.current?access.text:mode==='prior'?'嚴禁搜尋聊天記錄':mode==='quote-only'?'Please do not quote the chat history':
      !requests.includes(mode)&&/\p{Script=Han}/u.test(mode)?mode:'A different topic',{extra:{author:'user'}});
    const text=access?.current?access.text:requests.includes(mode)?mode:'Tell me about that evening',turnId=randomUUID(),attemptId=randomUUID();
    f.add(text,{id:turnId,extra:{author:'user',turnId}});
    const app=Fastify(),repository=new ConfigRepository(':memory:');
    t.after(async()=>{await app.close();repository.close()});
    const base='https://provider.example/v1/',protocol=!access&&mode.endsWith('-native')?mode:'openai-compatible';
    repository.approve(base,0);
    repository.activate(repository.save({base,key:'fixture-key',label:'Synthetic',model:'test',protocol,parameters:{}},1),2);
    const packets=[];
    let active=true,permitted;
    const revoke=()=>f.db.prepare("UPDATE messages SET revision=revision+1,payload=json_set(payload,'$.revoked',1) WHERE id=?").run(old);
    const plain=!!access||['one','empty-window'].includes(mode);
    const transport=async(_,req)=>{
      const n=packets.push(JSON.parse(Buffer.from(req.body)));
      if(n===2&&['revoked','session'].includes(mode)){
        if(mode==='revoked')revoke();
        else active=false;
        permitted=req.beforeSend();
        throw Error('blocked');
      }
      const name=n===1?search:mode==='write'?'create_signed_note':finish;
      const args=n===1?{keyword:'Cedar'}:{reply:['The sea','The hill'],quotes:mode==='mixed'?[
        {index:0,refs:['h99','h1']},{index:1,refs:['h2','m99']}
      ]:[
        {index:0,refs:['h1','h2']},{index:1,refs:['h2']}
      ],...mode==='withdraw'&&{withdraw:['h1']}};
      return new Response(mock(protocol,false,!plain,false,{id:'read'+n,name,args,text:'{"reply":["OK"]}'}),
        {headers:{'content-type':'application/json'}});
    };
    registerPrivateChat(app,{authorize:()=> 'owner',authorizedSession:()=>({id:'session'})},repository,transport,{},undefined,undefined,f.service,
      false,mode==='one'?{modelCalls:1}:undefined,...Array(15).fill(undefined),()=>active,undefined,f.repo.conversations,f.repo);
    const response=await app.inject({url:'/api/v1/b2/private-chat',method:'POST',payload:{
      turnId,attemptId,stream:false,memory:{...f.ref,message:turnId},context:{history:mode==='empty-window'?0:1},
      chatSource:{role:'A',id:turnId},input:{current:{id:turnId,text},history:[]}
    }});
    if(plain){
      assert.equal(response.statusCode,200,response.body);
      assert.equal(packets.length,1);
      if(access){
        assert.ok(packets[0].tools?.some(t=>t.function.name===search));
        assert.ok(packets[0].messages.some(message=>JSON.stringify(message.content).includes(access.text)));
        if(access.text==='不要搜记忆')assert.ok(!packets[0].tools.some(t=>t.function.name==='recall_character_memory'));
        assert.equal(response.json().reply.chatActions,undefined);
      }else assert.doesNotMatch(JSON.stringify(packets[0]),/search_chat_history/);
      return;
    }
    assert.equal(packets.length,2,response.body);
    assert.doesNotMatch(JSON.stringify(packets[0]),/Cedar/);
    assert.doesNotMatch(JSON.stringify(packets[1]),/Cedar private/);
    if(['withdraw','write','revoked','session'].includes(mode)){
      if(['revoked','session'].includes(mode))assert.equal(permitted,false);
      assert.notEqual(response.statusCode,200);
      assert.doesNotMatch(response.body,/Cedar/);
      return;
    }
    assert.equal(response.statusCode,200,response.body);
    const {reply,agentState}=response.json();
    assert.equal(response.json().agentBudget.modelCalls,2);
    if(mode==='openai-compatible'){
      const description=packets[1].tools[0].function.parameters.properties.quotes.description;
      assert.match(description,/h1.*search|search.*h1/i);
      assert.match(description,/sender.*text/i);
    }
    assert.equal(agentState.steps[0].write,false);
    assert.equal(agentState.steps[0].state,'completed');
    assert.doesNotMatch(JSON.stringify(agentState),/Cedar/);
    assert.deepEqual(reply.chatActions.quotes.map(q=>q.refs.map(r=>r.preview)),[['Cedar by the sea'],['Cedar on the hill']]);
    const cmd={receipt:reply.chatActions.receipt,source:{id:turnId,revision:1},withdraw:[],
      messages:reply.bubbles.map((text,i)=>({profile:{author:'char',text,turnId,attemptId,quotes:reply.chatActions.quotes[i].refs.map(r=>({id:r.id}))}}))};
    assert.equal(typeof checkChatReceipt(f.repo.conversations,'session','A',cmd),'function');
    revoke();
    assert.throws(()=>checkChatReceipt(f.repo.conversations,'session','A',cmd));
  });
}
test('history arguments cannot select an account, role, action or invalid interval',()=>{
  for(const extra of [{role:'b'},{account:'other'},{withdraw:['h1']},{keyword:' '},{until:'yesterday'},
    {from:'2025-01-02T00:00:00Z',until:'2025-01-01T00:00:00Z'}])
    assert.equal(historySearch.validateArguments({keyword:'lantern',...extra}),false);
});

test('account history can be quoted, located, regenerated, read silently or left unsearched',async t=>{
  const packets=[],old='Blue lantern by the gate',stamp=Date.parse('2025-01-01T10:00:00Z');
  const long='旧'.repeat(1500)+'末尾灯笼';
  const messages=Array.from({length:128},(_,i)=>({role:'a',id:'archive-'+i,author:i%2?'user':'char',
    text:i===0?old:i===1?'Blue lantern for you':i===2?long:'Recent '+i,createdAt:stamp+i*1000}));
  Object.assign(messages[0],{text:'Other topic\n'+old,bubbleParts:['Other topic',old],bubbleIds:['first','second']});
  Object.assign(messages[3],{text:'Rain today\nTake an umbrella',bubbleParts:['Rain today','Take an umbrella'],bubbleIds:['a','a']});
  messages.push({role:'b',id:'secret',author:'user',text:'Blue lantern other role',createdAt:stamp},
    {role:'a',id:'revoked',author:'user',text:'Blue lantern withdrawn',createdAt:stamp,revoked:true});
  let mode='quote',gate;
  const {page,failures,authority}=await openAccount(t,{user:{name:'Synthetic'},roles:['a','b'].map(id=>({id,name:id,permissions:{}})),
    messages,settings:{systemLanguage:'zh-CN',history:2,behavior4:true,replies2:true,maxReplies:3,charAutoVoice:true,charAutoImage:true}},undefined,options=>{
    const models=options.repository,base='https://provider.example/v1/',protocol='openai-compatible';
    models.approve(base,0);
    models.activate(models.save({base,key:'synthetic',label:'Local',model:'Test',protocol,parameters:{}},1),2);
    const app=createCore({...options,chat:{...options.chat,transport:async(_,request)=>{
      assert.ok(request.beforeSend());
      const packet=JSON.parse(request.body.toString());
      packets.push(packet);
      const second=packet.messages.at(-1).role==='tool';
      const plain=mode==='normal'||mode==='deny'||second&&['miss','silent'].includes(mode);
      const terms={miss:'nonexistent',long:'末尾灯笼',voice:'Spoken answer',duplicate:'umbrella',across:'topic\nBlue'};
      const args=second?{reply:[mode+' answer'],quotes:[{index:0,refs:terms[mode]?['h1']:mode==='quote'?['h2','h1']:['h1','h2']}]}:
        {keyword:terms[mode]??'blue lantern',from:'2025-01-01T00:00:00Z',until:'2025-01-02T00:00:00Z'};
      return new Response(mock(protocol,true,!plain,false,{id:'call'+packets.length,name:second?finish:search,args,
        text:JSON.stringify({reply:[mode+' answer']})}),{headers:{'content-type':'text/event-stream'}});
    }}});
    app.addHook('onRequest',async req=>{
      if(gate&&req.url.startsWith('/api/v1/business/archived-messages'))await gate.promise;
    });
    return app;
  });
  const voice='First\nSecond\nSpoken answer';
  authority.repo.conversations.saveMessages('a','seed-voice',{action:'append',messages:[{id:'clip',profile:{
    author:'user',kind:'voiceMessage',createdAt:stamp+200000,text:voice,voiceCaption:'First\nSecond',
    bubbleParts:['First','Second'],bubbleIds:['a','b'],recording:{mime:'audio/wav',base64:'UklGRgwAAABXQVZFZm10IAAAAAA='}
  }}]});
  for(let i=0;i<110;i++)authority.repo.conversations.saveMessages('a','seed-'+i,{action:'append',
    messages:[{id:'live-'+i,profile:{author:'user',text:'Later '+i,createdAt:stamp+210000+i}}]});
  const q=s=>page.locator(s);
  const enter=async()=>{
    await q('#dock [data-go=messages]').click();
    await q('[data-go=chat][data-role=a]').click();
  };
  const answer=()=>q('#thread .char-bubble').filter({hasText:mode+' answer'});
  const send=async text=>{
    await q('#chatForm textarea[name=message]').fill(text);
    await q('#chatForm .chat-send').click();
    await answer().waitFor({timeout:10000});
  };
  await page.goto(origin,{waitUntil:'networkidle'});
  await enter();
  await send('Remember that night?');
  assert.equal(packets.length,2);
  assert.ok(packets[0].tools.some(t=>t.function.name===search));
  assert.doesNotMatch(JSON.stringify(packets[0]),/Blue lantern/);
  const tool=packets[1].tools.map(t=>t.function);
  assert.deepEqual(tool.map(t=>t.name),[finish]);
  const fields=tool[0].parameters.properties;
  assert.deepEqual(fields.media.properties.kind.enum,['voice','image']);
  for(const field of ['withdraw','retract','memoryCandidate','wakeControl','desktopNote','insights'])assert.ok(!(field in fields));
  const result=packets[1].messages.at(-1).content;
  assert.doesNotMatch(result,/archive-|other role|withdrawn/);
  assert.deepEqual(JSON.parse(result).matches,[
    {ref:'h1',sender:'user',time:new Date(stamp+1000).toISOString(),text:'Blue lantern for you'},
    {ref:'h2',sender:'character',time:new Date(stamp).toISOString(),text:old}
  ]);
  assert.deepEqual(await answer().locator('blockquote').allTextContents(),[old]);
  assert.equal(await q('#thread [data-archived-id]').count(),0);
  assert.equal(await q('#thread .recorded-voice').count(),0);
  await page.reload({waitUntil:'networkidle'});
  await enter();
  await answer().waitFor();
  assert.deepEqual(await answer().locator('blockquote').allTextContents(),[old]);
  await answer().locator('blockquote').click();
  await q('#thread [data-archived-id="archive-0"].source-flash').waitFor();
  assert.equal(await q('#thread [data-archived-id="archive-0"].source-flash').innerText(),old);
  await answer().getByText('quote answer',{exact:true}).click();
  mode='regen';
  await q('[data-message=regen]').click();
  await answer().waitFor();
  await page.reload({waitUntil:'networkidle'});
  await enter();
  await answer().waitFor();
  assert.deepEqual(await answer().locator('blockquote').allTextContents(),['Blue lantern for you']);
  assert.equal(packets.length,4);
  for(const [scenario,id,expected] of [['duplicate',3,messages[3].text],['across',0,messages[0].text]]){
    mode=scenario;
    await send('Remember '+scenario+'?');
    assert.deepEqual(JSON.parse(packets.at(-1).messages.at(-1).content).matches.map(hit=>hit.text),[expected]);
    await page.reload({waitUntil:'networkidle'});
    await enter();
    await answer().waitFor();
    assert.deepEqual(await answer().locator('blockquote').allTextContents(),[expected]);
    await answer().locator('blockquote').click();
    const parts=q('#thread [data-archived-id="archive-'+id+'"].source-flash');
    await parts.first().waitFor();
    assert.deepEqual(await parts.allTextContents(),expected.split('\n'));
  }
  mode='long';
  await send('What did we say at the end?');
  const excerpt=JSON.parse(packets.at(-1).messages.at(-1).content).matches[0];
  assert.equal(excerpt.excerpt,true);
  assert.ok(long.endsWith(excerpt.text)&&excerpt.text.endsWith('末尾灯笼'));
  assert.ok(Buffer.byteLength(excerpt.text)<3200);
  assert.deepEqual(await answer().locator('blockquote').allTextContents(),[long]);
  mode='voice';
  await send('What was on that recording?');
  await page.reload({waitUntil:'networkidle'});
  await enter();
  await answer().waitFor();
  assert.deepEqual(await answer().locator('blockquote').allTextContents(),[voice]);
  // The first archive page replaces the live nodes after pagination.
  gate=Promise.withResolvers();
  try{
    await answer().locator('blockquote').click();
    await q('#thread .recorded-voice').waitFor();
  }
  finally{gate.resolve();}
  await q('#thread [data-archived-id]').first().waitFor();
  await q('#thread .recorded-voice.source-flash').waitFor();
  for(mode of ['silent','miss','normal','deny']){
    const n=packets.length;
    await send(mode==='deny'?'别翻聊天记录':mode+' turn');
    assert.equal(await answer().locator('blockquote').count(),0);
    assert.equal(packets.length-n,['silent','miss'].includes(mode)?2:1);
    if(mode==='miss'){
      assert.deepEqual(JSON.parse(packets.at(-1).messages.at(-1).content).matches,[]);
      assert.doesNotMatch(packets.at(-1).tools[0].function.parameters.properties.quotes.description,/\bh1\b/);
    }
    if(mode==='deny')assert.ok(packets.at(-1).tools.some(t=>t.function.name===search));
  }
  assert.deepEqual(failures,[]);
});
