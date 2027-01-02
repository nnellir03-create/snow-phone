import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createB2} from '../dist/b2/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';
import {textInput} from '../dist/contracts.js';
import {mock} from './sdk-provider.mjs';

const name='finish_private_reply';
const prompt={reply:['好呀','那晚上见'],reaction:'❤️',insights:{thought:'开心',perspective:null,wish:'明天见'}};
async function turn(t,protocol,args,options={}){
  const repository=new ConfigRepository(':memory:');
  const base=options.sol?'https://api.openai.com/v1/':'https://provider.example/v1/',port=8765,bootstrap='synthetic_combined_test_only_001';
  repository.approve(base,0);
  const id=repository.save({base,key:'fixture-key',label:'Synthetic',model:options.sol?'gpt-6.2-sol':'test',protocol,parameters:{}},1);
  repository.activate(id,2);
  const packets=[];
  let active=true;
  const transport=async(_url,input)=>{
    if(options.onConnect){
      await options.onConnect();
      if(input.beforeSend&&!input.beforeSend())throw Error('Request cancelled before sending');
    }
    packets.push(JSON.parse(input.body.toString()));
    options.onDispatch?.();
    if(options.revoke)active=false;
    const request=options.steps?.[packets.length-1]??{name,args};
    let body=mock(protocol,true,!options.plain,false,{...request,id:'op'+packets.length,text:JSON.stringify(args)});
    if(options.sol){
      assert.equal(_url.href,'https://api.openai.com/v1/responses');
      if(options.reject)return Response.json({error:{code:'invalid_function_parameters',param:'tools[1].secret_fixture',
        message:'secret_fixture fixture-key'}},{status:400});
      body='data: '+JSON.stringify({type:'response.completed',response:{status:'completed',output:[
        {type:'function_call',call_id:'call_test',name,arguments:JSON.stringify(args)}
      ]}})+'\n\n';
    }
    if(options.mix){
      const [first,...rest]=body.split('\n\n');
      const json=JSON.parse(first.slice(6));
      json.choices[0].delta.tool_calls.push({type:'function',index:1,id:'second',function:{name:'select_voice_reply',arguments:'{}'}});
      body=['data: '+JSON.stringify(json),...rest].join('\n\n');
    }
    return new Response(body,{headers:{'content-type':'text/event-stream'}});
  };
  const app=createB2({port,bootstrap,repository,transport,core:{register(host,access,headers){
    // A server-only account turn. No browser bridge, memory read or plugin is registered.
    registerPrivateChat(host,access,repository,transport,headers,undefined,{privateOwner:true},
      options.memory,...Array(17).fill(undefined),/* accountActive */options.local?undefined:()=>active,
      undefined,options.chat,undefined,!options.legacy);
  }}});
  t.after(()=>app.close());
  const host='127.0.0.1:'+port,origin='http://'+host;
  const open=await app.inject({method:'POST',url:'/api/v1/b2/session',headers:{host,origin,authorization:'Bearer '+bootstrap}});
  assert.equal(open.statusCode,200);
  const headers={host,origin,cookie:open.headers['set-cookie'].split(';')[0],'x-snow-csrf':open.json().csrf};
  const turnId=randomUUID();
  const response=await app.inject({method:'POST',url:'/api/v1/b2/private-chat',headers,payload:{
    ...(options.chat&&{chatSource:{role:'test-role',id:'msg'}}),
    ...(options.memory&&{memory:{channel:randomUUID(),binding:randomUUID(),message:'msg'}}),
    stream:true,turnId,attemptId:randomUUID(),personal:options.local?undefined:{mcp:true,nativeMedia:true},
    input:{current:{...(options.chat&&{id:turnId}),text:options.text??'晚上见'},history:[],app:options.app??{reactions:'❤️ 👍',media:'voice,image'},
      ...(options.documents&&{worldbook:'w'.repeat(9000),history:Array.from({length:16},(_,i)=>({role:i%2?'assistant':'user',text:'h'.repeat(900)}))})},
    ...(options.documents&&{chatDocuments:options.documents}),
    context:{maxReplies:2}
  }});
  if(options.denied){
    assert.equal(response.statusCode,403,response.body);
    assert.equal(packets.length,0);
    return;
  }
  assert.equal(response.statusCode,200,response.body);
  const frames=response.body.trim().split(/\n\n/).map(f=>JSON.parse(f.split('data: ')[1]));
  const end=frames.at(-1);
  if(options.onConnect)assert.equal(packets.length,0,'No private message body may leave after withdrawal');
  else assert.match(JSON.stringify(packets[0]),/use_package|finish_private_reply|Use the offered tools/);
  return {packets,end,frames};
}
test('current documents take priority over optional history and worldbook',async t=>{
  const documents=[{part:1,name:'brief.txt',content:'Current document '+'a'.repeat(9000)}];
  const {packets}=await turn(t,'openai-compatible',prompt,{documents});
  assert.equal(JSON.stringify(packets[0]).split('Current document ').length,2);
});
for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
  for(const media of [undefined,{kind:'voice'},{kind:'image',description:'Two birds on a branch at sunset.'}]){
    test(protocol+' finishes the reply, insights, reaction and '+(media?.kind??'text')+' in one model request',async t=>{
      const {end,packets}=await turn(t,protocol,{...prompt,...(media&&{media})});
      assert.equal(packets.length,1);
      assert.equal(end.code,undefined);
      assert.deepEqual(end.reply.bubbles,prompt.reply);
      assert.deepEqual(end.reply.insights,{thought:'开心',wish:'明天见'});
      assert.equal(end.reply.reaction,'❤️');
      assert.deepEqual(end.reply.media,media?{...media,bubbleIndex:0}:undefined);
      assert.deepEqual(end.modelRounds[0].selected,[name]);
      assert.equal(end.calls,1);
      assert.doesNotMatch(JSON.stringify(end.modelRounds),/好呀|Two birds|❤️/);
    });
  }
}
for(const [label,patch,options] of [
  ['wrong reaction',{reaction:'🔥'}],
  ['reaction disabled',{reaction:'👍'},{app:{media:'voice'}}],
  ['declined voice',{media:{kind:'voice'}},{text:'只发文字就好'}],
  ['declined image',{media:{kind:'image',description:'A leaf'}},{app:{media:'voice',reactions:'❤️'}}],
  ['private scene',{media:{kind:'image',description:'https://example.test/private'}}],
  ['two attachments',{media:{kind:'voice',description:'A leaf'}}],
  ['write field',{avatarAction:{type:'change_avatar',imagePrompt:'A leaf'}}],
  ['invitations',{voiceCall:true}],
  ['blank text',{reply:[' ']}],['too many bubbles',{reply:['a','b','c']}],
  ['unknown insight',{insights:{admin:true}}],
  ['mixed choices',{},{mix:true}],['session changed',{},{revoke:true}],
  ['choice already made',{},{steps:[{name:'select_voice_reply',args:{}}]}]
]){
  test('Combined reply rejects '+label+' without delivery after at most one correction',async t=>{
    const {end,packets}=await turn(t,'openai-compatible',{...prompt,...patch},{...options,legacy:true});
    if(!options?.steps){
      const current=await turn(t,'openai-compatible',{...prompt,...patch},options);
      assert.equal(current.packets.length,1);
      assert.equal(current.end.code,options?.revoke?'configuration_changed':'invalid_tool_arguments');
      assert.equal(current.end.reply,undefined);
    }
    assert.equal(end.code,options?.revoke?'configuration_changed':options?.steps?'tool_not_registered':'invalid_tool_arguments');
    assert.equal(end.reply,undefined);
    assert.equal(packets.length,options?.revoke?1:2);
    if(!options?.steps&&!options?.revoke){
      assert.equal(end.modelRounds[1].trigger,'correction');
      assert.ok(end.modelRounds.every(r=>r.receipts===0&&r.rejection));
    }
  });
}
test('Combined account choices ignore unvalidated reply fields',async t=>{
  const {end,packets}=await turn(t,'openai-compatible',{...prompt,media:{kind:'voice',bubbleIndex:0}},{plain:true});
  assert.equal(packets.length,1);
  assert.equal(end.reply.reaction,'');
  assert.equal(end.reply.media,undefined);
  assert.deepEqual(end.reply.bubbles,prompt.reply);
});

test('Reaction-only final reply grants no attachment kind and protects provider secrets',async t=>{
  const {packets,end}=await turn(t,'openai-compatible',{...prompt,reply:['fixture-key']},{app:{reactions:'❤️'}});
  assert.equal(end.calls,1);
  assert.equal(end.reply.reaction,'❤️');
  assert.deepEqual(end.reply.bubbles,['[redacted]']);
  const schema=packets[0].tools.find(t=>t.function.name===name).function.parameters;
  assert.ok(!schema.properties.media);
  assert.deepEqual(schema.properties.reaction.enum,['❤️']);
});
test('A single authorized media choice needs no emoji permission or discovery',async t=>{
  const {packets,end}=await turn(t,'openai-compatible',{reply:['Hi'],media:{kind:'voice'}},{app:{media:'voice'}});
  assert.deepEqual(end.reply.media,{kind:'voice',bubbleIndex:0});
  assert.equal(end.reply.reaction,'');
  assert.equal(end.calls,1);
  const schema=packets[0].tools.find(t=>t.function.name===name).function.parameters;
  assert.ok(!schema.properties.reaction&&!schema.properties.media.properties.description);
});

test('Only a validated reply can suggest a review category, with no model-authored memory or extra request',async t=>{
  const suggested=[];
  const memory={prepare:()=> 'a',current:()=> 'a',recall:async()=>()=>{},
    openTools:()=>({definitions:[],verify(){},sent(){},available:()=>[],has:()=>false,canCorrect:()=>false,
      canSuggest:()=>true,suggest:category=>suggested.push(category)})};
  const args={...prompt,memoryCandidate:'preference'};
  const {end,packets}=await turn(t,'openai-compatible',args,{memory,text:'我喜欢清茶。'});
  assert.equal(end.calls,1);
  assert.equal(packets.length,1);
  assert.deepEqual(end.reply.bubbles,prompt.reply);
  assert.equal(end.reply.memoryCandidate,undefined);
  assert.deepEqual(suggested,['preference']);
  const fake=await turn(t,'openai-compatible',{...args,memoryCandidate:{content:'invented'}},{memory});
  assert.equal(fake.end.code,'invalid_tool_arguments');
  const disabled=await turn(t,'openai-compatible',args);
  assert.equal(disabled.end.code,'invalid_tool_arguments');
  const cancelled=await turn(t,'openai-compatible',args,{memory,revoke:true});
  assert.equal(cancelled.end.code,'configuration_changed');
  assert.deepEqual(suggested,['preference']);
});

for(const legacy of [false,true])for(const single of [false,true]){
  test('one source per final bubble with duplicate indices • single='+single+' legacy='+legacy,async t=>{
    const media=single?{kind:'voice'}:{kind:'image',description:'Two birds on a branch at sunset.'};
    const {end,packets}=await turn(t,'openai-compatible',{reply:['One','Two'],media,quotes:[
      {index:1,refs:['m1']},{index:0,refs:['m2','m4','m1']},{index:0,refs:['m1']}
    ]},{legacy,chat:privateThread(),app:{media:'voice,image',...(single&&{singleBubble:'enabled'})}});
    assert.equal(packets.length,1);
    assert.equal(end.code,undefined);
    assert.deepEqual(end.reply.bubbles,single?['One\n\nTwo']:['One','Two']);
    assert.deepEqual(end.reply.media,{...media,bubbleIndex:0});
    assert.deepEqual(end.reply.chatActions.quotes,[
      {index:0,refs:[{id:'new-user',preview:'新问题'}]},
      ...single?[]:[{index:1,refs:[{id:'msg',preview:'晚上见'}]}]
    ]);
  });
}
test('one source per final bubble even with repeated IDs and a filtered first entry',async t=>{
  const {end,packets}=await turn(t,'openai-compatible',{reply:['OK'],quotes:[
    {index:0,refs:['m2']},{index:0,refs:['m1','m1','m4']}
  ]},{chat:privateThread(),app:{singleBubble:'enabled'}});
  assert.equal(packets.length,1);
  assert.equal(end.code,undefined);
  assert.deepEqual(end.reply.bubbles,['OK']);
  assert.deepEqual(end.reply.chatActions.quotes,[{index:0,refs:[{id:'msg',preview:'晚上见'}]}]);
});
test('a later source moves to the merged bubble and can recur across separate replies',async t=>{
  for(const single of [true,false]){
    const {end,packets}=await turn(t,'openai-compatible',{reply:['One','Two'],quotes:[
      {index:0,refs:[single?'m2':'m4']},{index:1,refs:['m4','m4']}
    ]},{chat:privateThread(),app:single?{singleBubble:'enabled'}:{}});
    assert.equal(packets.length,1);
    assert.deepEqual(end.reply.bubbles,single?['One\n\nTwo']:['One','Two']);
    assert.deepEqual(end.reply.chatActions.quotes,end.reply.bubbles.map((_,index)=>({
      index,refs:[{id:'new-user',preview:'新问题'}]
    })));
  }
});
for(const legacy of [false,true])test('mixed unknown quote IDs keep authorized choices without retry • '+legacy,async t=>{
  const {end,packets}=await turn(t,'openai-compatible',{reply:['One','Two'],media:{kind:'voice'},quotes:[
    {index:0,refs:['m99','m4']},{index:1,refs:['m1','h99']},{index:0,refs:['m98']}
  ]},{legacy,chat:privateThread(),app:{media:'voice'}});
  assert.equal(packets.length,1);
  assert.equal(end.code,undefined);
  assert.deepEqual(end.reply.bubbles,['One','Two']);
  assert.deepEqual(end.reply.media,{kind:'voice',bubbleIndex:0});
  assert.deepEqual(end.reply.chatActions.quotes,[
    {index:0,refs:[{id:'new-user',preview:'新问题'}]},{index:1,refs:[{id:'msg',preview:'晚上见'}]}
  ]);
});
test('a correction skips unknown quote IDs without changing its withdrawal target',async t=>{
  const {end,packets}=await turn(t,'openai-compatible',{reply:['Correction'],withdraw:['m2'],
    quotes:[{index:0,refs:['m99','m4']}]},{chat:privateThread(),app:{}});
  assert.equal(packets.length,1);
  assert.deepEqual(end.reply.chatActions.withdraw,[{id:'new-b',revision:3}]);
  assert.deepEqual(end.reply.chatActions.quotes,[{index:0,refs:[{id:'new-user',preview:'新问题'}]}]);
});
test('quote preferences stay with the character and do not trigger automatic quotes',async t=>{
  for(const text of ['请引用上一句','不要引用','你居然还记得']){
    const {end,packets}=await turn(t,'openai-compatible',{reply:['OK']},{text,chat:privateThread(),app:{}});
    assert.deepEqual(end.reply.bubbles,['OK']);
    assert.equal(end.reply.chatActions,undefined);
    assert.match(packets[0].messages[0].content,/requests? (?:to quote|for a quote).*not to quote/i);
    assert.match(packets[0].messages[0].content,/speaker.*meaning/i);
  }
});
function privateThread(){
  const ref=(id,author,preview,archived=false)=>({id,revision:3,author,preview,withdrawable:!archived&&author==='char',
    ...(archived&&{archived:true})});
  return {chatSourceCurrent:()=>true,chatContext(_source,_turn,text){
    const prior=[ref('old-user','user','旧问题',true),ref('old-char','char','旧回答',true),
      ref('new-user','user','新问题'),ref('new-a','char','回答甲'),ref('new-b','char','回答乙')];
    return {history:prior.map(ref=>({ref,role:ref.author==='user'?'user':'assistant',text:ref.preview})),
      current:ref('msg','user',text),quotes:[]};
  }};
}
for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
  test(protocol+' validates multi-quote and withdrawal choices in one reply',async t=>{
    const {end,packets,frames}=await turn(t,protocol,{reply:['说错了','再说一次'],retract:[0],withdraw:['m2','m3'],
      quotes:[{index:0,refs:['m1','m4']},{index:1,refs:['m5','m6','m1']}]},{chat:privateThread(),app:{}});
    assert.equal(packets.length,1);
    assert.equal(end.code,undefined);
    const actions=end.reply.chatActions;
    assert.deepEqual(actions.retract,[0]);
    assert.deepEqual(actions.withdraw,[{id:'new-b',revision:3},{id:'new-a',revision:3}]);
    assert.deepEqual(actions.quotes[0],{index:0,refs:[{id:'msg',preview:'晚上见'}]});
    assert.deepEqual(actions.quotes[1].refs.map(row=>[row.id,row.archived]),[['old-char',true]]);
    assert.ok(actions.receipt);
    assert.doesNotMatch(JSON.stringify(packets),/old-char|new-user/);
    assert.doesNotMatch(JSON.stringify(end.modelRounds),/新问题|说错了|旧回答/);
    // Temporary text is delivered only in its final bubble for the authorized page to animate.
    assert.deepEqual(end.reply.bubbles,['说错了','再说一次']);
    const visible=structuredClone(frames);
    visible.at(-1).reply.bubbles[0]='';
    assert.doesNotMatch(JSON.stringify(visible),/说错了/);
  });
}
test('A request to act on a user message keeps the manual withdrawal rule in the model instructions',async t=>{
  const {packets}=await turn(t,'openai-compatible',{reply:['请你手动撤回。']},{
    local:true,chat:privateThread(),text:'帮我撤回我发的消息',app:{}
  });
  const body=JSON.stringify(packets[0]);
  assert.match(body,/Only the user can manually withdraw their own messages/);
  assert.match(body,/Never withdraw, delete, hide, or modify a user/);
  assert.match(body,/even if the user explicitly asks/);
});

test('Local chat can withdraw without sending a new bubble or enabling unrelated tools',async t=>{
  const {end,packets}=await turn(t,'openai-compatible',{reply:[],withdraw:['m3']},{local:true,chat:privateThread(),app:{}});
  assert.deepEqual(end.reply.bubbles,[]);
  assert.deepEqual(end.reply.chatActions.withdraw,[{id:'new-a',revision:3}]);
  assert.deepEqual(packets[0].tools.map(tool=>tool.function.name),[name]);
});
for(const [label,patch] of [
  ['unsent bubble',{retract:[1]}],['no withdrawal',{reply:[]}],['user message',{withdraw:['m4']}],
  ['archived character message',{withdraw:['m5']}],['current input',{withdraw:['m1']}],
  ['repeated target',{withdraw:['m2','m2']}],
  ['withdrawn quote',{withdraw:['m2'],quotes:[{index:0,refs:['m2']}]}],['unseen source',{quotes:[{index:0,refs:['m99']}]}],
  ['invalid quote bubble',{quotes:[{index:1,refs:['m1']}]}],
  ['repeated unseen source',{quotes:[{index:0,refs:['m99','m99']}]}]
])test('Chat actions reject '+label,async t=>{
  const {end,packets}=await turn(t,'openai-compatible',{reply:['好'],...patch},{chat:privateThread(),app:{},legacy:true});
  const current=await turn(t,'openai-compatible',{reply:['好'],...patch},{chat:privateThread(),app:{}});
  assert.equal(current.packets.length,1);
  assert.equal(current.end.code,'invalid_tool_arguments');
  if(label==='invalid quote bubble')assert.equal(current.end.modelRounds[0].replyIssue,'combination');
  assert.equal(current.end.reply,undefined);
  assert.equal(end.code,'invalid_tool_arguments');
  assert.equal(end.reply,undefined);
  assert.equal(packets.length,2);
  assert.ok(end.modelRounds.every(r=>r.receipts===0));
});
test('Ordinary JSON never requests withdrawal or quotes, even when the tool is offered',async t=>{
  const {end}=await turn(t,'openai-compatible',{reply:['好'],withdraw:['m2'],quotes:[{index:0,refs:['m1']}]},
    {chat:privateThread(),plain:true,app:{}});
  assert.deepEqual(end.reply.bubbles,['好']);
  assert.equal(end.reply.chatActions,undefined);
});
test('An empty single-bubble reply stays empty, and attachments cannot target retracted text',async t=>{
  const options={chat:privateThread(),app:{singleBubble:'enabled',media:'voice'}};
  const {end}=await turn(t,'openai-compatible',{reply:[],withdraw:['m2']},options);
  assert.deepEqual(end.reply.bubbles,[]);
  assert.equal(end.reply.media,undefined);
  assert.equal(end.reply.voiceCall,undefined);
  for(const args of [{reply:['Hi'],retract:[0]},{reply:[],withdraw:['m2']}]){
    const invalid=await turn(t,'openai-compatible',{...args,media:{kind:'voice'}},options);
    assert.equal(invalid.end.code,'invalid_tool_arguments');
  }
});
test('A role mismatch is rejected before reading chat context or contacting a provider',async t=>{
  const chat={chatContext(){assert.fail('Mismatched role must not be read');}};
  await turn(t,'openai-compatible',{reply:['Hi']},{chat,memory:{prepare:()=> 'other'},denied:true});
});
for(const local of [true,false])test((local?'Local':'Account')+' chat rechecks withdrawn history and quotes after connection setup',async t=>{
  const chat=privateThread(),build=chat.chatContext;
  let connected=0,rechecked=0;
  chat.chatContext=(...args)=>{
    const context=build(...args);
    context.quotes=[context.history[0].ref];
    context.verify=()=>{
      if(!connected)return true;
      rechecked++;
      return false;
    };
    return context;
  };
  const {end}=await turn(t,'openai-compatible',{reply:['Hi']},{chat,local,app:{},onConnect(){connected++;}});
  assert.equal(connected,1);
  assert.ok(rechecked>0);
  assert.ok(end.code);
  assert.equal(end.reply,undefined);
});

test('Recheck the user turn and visible history before returning an action receipt',async t=>{
  for(const target of ['source','history']){
    let active=true;
    const chat=privateThread();
    if(target==='source')chat.chatSourceCurrent=()=>active;
    else{
      const context=chat.chatContext;
      chat.chatContext=(...args)=>({...context(...args),verify:()=>active});
    }
    const {end,packets}=await turn(t,'openai-compatible',{reply:[],withdraw:['m2']},
      {chat,app:{},onDispatch:()=>{active=false;}});
    assert.equal(end.code,'app_tool_permission_denied');
    assert.equal(end.reply,undefined);
    assert.equal(packets.length,1);
  }
});
for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
  test(protocol+' corrects one rejected private batch without leaking arguments',async t=>{
    const steps=[{name,args:{...prompt,reaction:'PRIVATE_BAD_VALUE'}},{name,args:prompt}];
    const {end,packets}=await turn(t,protocol,prompt,{steps,legacy:true});
    assert.equal(packets.length,2);
    assert.equal(end.calls,2);
    assert.deepEqual(end.reply.bubbles,prompt.reply);
    assert.deepEqual(end.modelRounds[0].rejection,{tool:name,reason:'schema'});
    assert.deepEqual(end.modelRounds[0].selected,[]);
    assert.equal(end.modelRounds[0].receipts,0);
    assert.equal(end.modelRounds[1].trigger,'correction');
    assert.doesNotMatch(JSON.stringify([end.modelRounds,packets[1]]),/PRIVATE_BAD_VALUE/);
    assert.match(JSON.stringify(packets[1]),/No tool in the rejected batch ran/);
  });
}
test('Ordinary replies discard unsolicited old and self quotes without losing text or the current user quote',async t=>{
  const {end,packets}=await turn(t,'openai-compatible',{reply:['OK','See you'],quotes:[
    {index:0,refs:['m2','m6']},{index:1,refs:['m1','m5']}]},{chat:privateThread(),app:{}});
  assert.equal(packets.length,1);
  assert.deepEqual(end.reply.bubbles,['OK','See you']);
  assert.deepEqual(end.reply.chatActions.quotes,[{index:1,refs:[{id:'msg',preview:'晚上见'}]}]);
});

for(const reject of [false,true])test('Private Sol reports the Responses endpoint and '+(reject?'safe bad request fields':'the terminal reply'),async t=>{
  const {end,packets,frames}=await turn(t,'openai-compatible',prompt,{sol:true,reject});
  assert.equal(packets.length,1);
  assert.equal(packets[0].store,false);
  assert.ok(packets[0].tools.some(tool=>tool.name===name));
  assert.equal(end.target,'https://api.openai.com/v1/responses');
  assert.equal(frames[0].target,end.target);
  if(reject){
    assert.equal(end.upstreamStatus,400);
    assert.equal(end.upstreamCode,'invalid_function_parameters');
    assert.equal(end.upstreamParam,'tools');
    assert.doesNotMatch(JSON.stringify(frames),/secret_fixture|fixture-key/);
    assert.equal(end.reply,undefined);
  }else{
    assert.deepEqual(end.reply.bubbles,prompt.reply);
    assert.equal(end.modelRounds[0].receipts,1);
    assert.ok(end.agentBudget.usedTokens>0);
    assert.equal(end.agentBudget.usedTokens+end.agentBudget.remainingTokens,end.agentBudget.limitTokens);
  }
});

test('An enabled account can quote the current line and react in the same private reply',async t=>{
  const {packets,end}=await turn(t,'openai-compatible',{reply:['See you'],quotes:[{index:0,refs:['m1']}],reaction:'❤️'},
    {chat:privateThread(),app:{reactions:'❤️ 👍'}});
  assert.equal(packets.length,1);
  const rules=packets[0].messages[0].content;
  assert.doesNotMatch(rules,/Set reaction to an empty string/);
  assert.match(rules,/finish_private_reply[^.]*reaction/);
  assert.match(rules,/"refs":\["m1"\]/);
  assert.deepEqual(end.reply.chatActions.quotes,[{index:0,refs:[{id:'msg',preview:'晚上见'}]}]);
  assert.equal(end.reply.reaction,'❤️');
});

test('a private sticker can accompany a quoted reply and reaction in one model call',async t=>{
  const {packets,end}=await turn(t,'openai-compatible',{reply:['See you'],quotes:[{index:0,refs:['m1']}],reaction:'❤️',stickerIndex:3},
    {chat:privateThread(),app:{reactions:'❤️ 👍',stickers:'[[3,"Wave"]]'}});
  assert.equal(packets.length,1);
  assert.match(JSON.stringify(packets[0].tools),/stickerIndex/);
  assert.match(JSON.stringify(packets[0].messages),/Wave/);
  assert.deepEqual(end.reply.sticker,{index:3,name:'Wave'});
  assert.equal(end.reply.reaction,'❤️');
  assert.deepEqual(end.reply.chatActions.quotes,[{index:0,refs:[{id:'msg',preview:'晚上见'}]}]);
});

test('A compatible provider can send one final bubble as text without a retry or action',async t=>{
  const {end,packets}=await turn(t,'openai-compatible',{reply:'晚上见'});
  assert.equal(packets.length,1);
  assert.equal(end.calls,1);
  assert.equal(end.code,undefined);
  assert.deepEqual(end.reply.bubbles,['晚上见']);
  assert.deepEqual(end.modelRounds[0].selected,[name]);
});
for(const [field,args] of [
  ['reply',{reply:' '}],['reply',{reply:{text:'PRIVATE_BAD_VALUE'}}],
  ['reaction',{reply:['ok'],reaction:'PRIVATE_BAD_VALUE'}],
  ['unknown',{reply:'ok',PRIVATE_BAD_VALUE:'text'}],
  ['media',{reply:['ok'],media:{kind:'image',description:'https://example.test/PRIVATE_BAD_VALUE'}}]
])test('Final reply failure identifies only the safe field without a retry • '+field,async t=>{
  const {end,packets}=await turn(t,'openai-compatible',args);
  assert.equal(packets.length,1);
  assert.equal(end.code,'invalid_tool_arguments');
  assert.equal(end.reply,undefined);
  const round=end.modelRounds[0];
  assert.deepEqual(round.rejection,{tool:name,reason:'schema'});
  assert.deepEqual(round.selected,[]);
  assert.equal(round.receipts,0);
  assert.equal(round.replyIssue,field);
  assert.doesNotMatch(JSON.stringify(end),/PRIVATE_BAD_VALUE/);
});

test('A reserved extra JSON key cannot turn a malformed final call into a plain bubble',async t=>{
  const {end,packets}=await turn(t,'openai-compatible',{reply:'ok',['__proto__']:'PRIVATE_BAD_VALUE'});
  assert.equal(packets.length,1);
  assert.equal(end.code,'invalid_tool_arguments');
  assert.equal(end.reply,undefined);
  assert.equal(end.modelRounds[0].receipts,0);
  assert.doesNotMatch(JSON.stringify(end),/PRIVATE_BAD_VALUE/);
});

const offeredReactions='❤️ 👍 👎 😂 ‼️ ❓ 🥰 😭 😮 🔥 🎉 ✨';
for(const [label,reaction,expected] of [
  ['null',null,''],['empty','',''],['spaces','   ',''],['heart variant','❤','❤️'],
  ['punctuation variant',' ‼ ','‼️'],['trim',' 👍 ','👍'],['unsupported','🙂',''],
  ['compound','👩‍💻',''],['multiple',['❤️','👍'],''],['array',['❤️'],''],['two emoji','👍🙂','']
])test('Optional reaction keeps valid text and the current quote • '+label,async t=>{
  const args={reply:['收到'],reaction,quotes:[{index:0,refs:['m1']}]};
  const {end,packets}=await turn(t,'openai-compatible',args,{chat:privateThread(),app:{reactions:offeredReactions}});
  assert.equal(packets.length,1);
  assert.equal(end.code,undefined);
  assert.deepEqual(end.reply.bubbles,args.reply);
  assert.equal(end.reply.reaction,expected);
  assert.deepEqual(end.reply.chatActions.quotes,[{index:0,refs:[{id:'msg',preview:'晚上见'}]}]);
  assert.deepEqual(end.modelRounds[0].selected,[name]);
  assert.equal(end.modelRounds[0].replyIssue,undefined);
});
test('Reaction fallback cannot legalize an unknown action, bad reference, or empty bubble',async t=>{
  for(const invalid of [{unexpected:true},{quotes:[{index:0,refs:['m99']}]},{reply:[' ']},{withdraw:['m1']}]){
    const {end,packets}=await turn(t,'openai-compatible',{reply:['ok'],reaction:'🙂',...invalid},
      {chat:privateThread(),app:{reactions:offeredReactions}});
    assert.equal(packets.length,1);
    assert.equal(end.code,'invalid_tool_arguments');
    assert.equal(end.reply,undefined);
    assert.equal(end.modelRounds[0].receipts,0);
  }
});
test('single-bubble tool replies fit the next history item without losing either 8000-character part',async t=>{
  const reply=['a'.repeat(8000),'b'.repeat(8000)];
  const {end,packets}=await turn(t,'openai-compatible',{reply,quotes:[
    {index:0,refs:['m1','m4']},{index:1,refs:['m4']}
  ]},{chat:privateThread(),app:{singleBubble:'enabled'}});
  assert.equal(packets.length,1);
  assert.equal(end.code,undefined);
  assert.equal(end.reply.bubbles.length,1);
  assert.equal(end.reply.bubbles[0].length,16000);
  assert.equal(end.reply.bubbles[0],reply.join(''));
  assert.ok(textInput.safeParse({current:{text:'Next'},history:[{role:'assistant',text:end.reply.bubbles[0]}]}).success);
  assert.deepEqual(end.reply.chatActions.quotes,[{index:0,refs:[{id:'msg',preview:'晚上见'}]}]);
});
test('a single tool bubble cannot exceed the history limit even without separators',async t=>{
  const {end}=await turn(t,'openai-compatible',{reply:['a'.repeat(8000),'b'.repeat(8001)],quotes:[{index:0,refs:['m1']}]},
    {chat:privateThread(),app:{singleBubble:'enabled'}});
  assert.equal(end.code,'invalid_tool_arguments');
  assert.equal(end.reply,undefined);
});
test('Ordinary replies keep explicit sources and filter unrequested history',async t=>{
  const chat=privateThread(),read=chat.chatContext;
  chat.chatContext=(...args)=>{
    const context=read(...args);
    context.quotes=[{...context.history[1].ref}];
    return context;
  };
  const {end,packets}=await turn(t,'openai-compatible',{reply:['收到','今晚见'],quotes:[
    {index:0,refs:['m2','m1']},{index:1,refs:['m6','m1']}
  ]},{chat,app:{}});
  assert.equal(packets.length,1);
  assert.deepEqual(end.reply.bubbles,['收到','今晚见']);
  assert.deepEqual(end.reply.chatActions.quotes,[
    {index:0,refs:[{id:'old-char',archived:true,preview:'旧回答'}]},
    {index:1,refs:[{id:'msg',preview:'晚上见'}]}
  ]);
});

for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
  test(protocol+' maps distinct queued sources and keeps one per bubble',async t=>{
    const chat=privateThread(),read=chat.chatContext;
    chat.chatContext=(...args)=>({...read(...args),currentParts:['One','Two'],currentIds:['first','second']});
    const {end,packets}=await turn(t,protocol,{reply:['Second point','Both points'],quotes:[
      {index:1,refs:['m1','m2']},{index:0,refs:['m2']}]},{text:'One\nTwo',chat,app:{splitBubbles:'enabled'}});
    assert.equal(packets.length,1);
    assert.equal(end.code,undefined);
    assert.deepEqual(end.reply.bubbles,['Second point','Both points']);
    const first={id:'msg',bubbleId:'first',preview:'One'},second={id:'msg',bubbleId:'second',preview:'Two'};
    assert.deepEqual(end.reply.chatActions.quotes,[{index:0,refs:[second]},{index:1,refs:[first]}]);
    assert.ok(end.reply.chatActions.receipt);
  });
  test(protocol+' can quote an earlier user line while retaining the current source and ignoring self quotes',async t=>{
    const {end,packets}=await turn(t,protocol,{reply:['说的就是这句','今晚见'],reaction:'🙂',
      quotes:[{index:0,refs:['m4','m2']},{index:1,refs:['m1']}]},
      {chat:privateThread(),app:{reactions:offeredReactions}});
    assert.equal(packets.length,1);
    assert.equal(end.code,undefined);
    assert.deepEqual(end.reply.chatActions.quotes,[
      {index:0,refs:[{id:'new-user',preview:'新问题'}]},
      {index:1,refs:[{id:'msg',preview:'晚上见'}]}
    ]);
    assert.equal(end.reply.reaction,'');
    assert.equal(end.calls,1);
  });
}
test('A standalone earlier user quote is preserved and the model is told how to select it',async t=>{
  const {end,packets}=await turn(t,'openai-compatible',{reply:['好'],quotes:[{index:0,refs:['m4']}]},
    {chat:privateThread(),app:{}});
  assert.deepEqual(end.reply.chatActions?.quotes,[{index:0,refs:[{id:'new-user',preview:'新问题'}]}]);
  const tool=packets[0].tools.find(t=>t.function.name===name);
  assert.match(tool.function.parameters.properties.quotes.description,/earlier user/i);
  assert.equal(tool.function.parameters.properties.quotes.items.properties.refs.maxItems,1);
  assert.match(packets[0].messages[0].content,/Quotes are optional.*most directly related/);
  assert.match(packets[0].messages[0].content,/earlier user/i);
  assert.doesNotMatch(JSON.stringify(packets),/new-user|new-a|old-user/);
});

test('An earlier quote cannot survive a changed source or reach outside visible messages',async t=>{
  for(const mode of ['changed','withdrawn','outside']){
    const chat=privateThread(),read=chat.chatContext;
    let current=true;
    chat.chatContext=(...args)=>{
      const thread=read(...args);
      if(mode==='withdrawn')thread.history[2]={role:'user',text:'',withdrawn:true};
      if(mode==='outside')thread.history=thread.history.slice(-2);
      return {...thread,verify:()=>current};
    };
    const {end,packets}=await turn(t,'openai-compatible',{reply:['ok'],quotes:[{index:0,refs:['m4']}]},
      {chat,app:{},onDispatch:()=>{if(mode==='changed')current=false;}});
    assert.equal(packets.length,1);
    assert.equal(end.reply?.chatActions,undefined);
    if(mode==='changed')assert.equal(end.code,'app_tool_permission_denied');
    if(mode==='outside')assert.equal(end.code,'invalid_tool_arguments');
    if(mode==='withdrawn')assert.doesNotMatch(JSON.stringify(packets),/新问题/);
  }
});
test('Withheld reaction variants stay restricted for a limited catalog',async t=>{
  for(const reaction of ['❤️','❤','❤︎','‼','😂️']){
    const {end,packets}=await turn(t,'openai-compatible',{reply:['ok'],reaction},
      {chat:privateThread(),app:{reactions:'👍'}});
    assert.equal(packets.length,1);
    assert.equal(end.code,'invalid_tool_arguments',reaction);
    assert.equal(end.reply,undefined);
  }
});
test('Custom quick reactions offer exactly the saved emoji to both tools',async t=>{
  const reactions='🫶 🫠 🥹 🤍 🥳 😘 🐈 🌷 👩‍💻 👋🏽 🇨🇳 1️⃣';
  const {packets,end}=await turn(t,'openai-compatible',{reply:['ok'],reaction:'👩‍💻'},
    {chat:privateThread(),app:{reactions}});
  assert.equal(packets.length,1);
  for(const tool of [name,'react_to_message']){
    const schema=packets[0].tools.find(t=>t.function.name===tool)?.function.parameters;
    assert.deepEqual(schema?.properties.reaction.enum,reactions.split(' '));
  }
  assert.equal(end.reply.reaction,'👩‍💻');
});
test('A malformed custom slot cannot offer text or discard neighboring emoji',async t=>{
  const reactions='🫶 invalid 🥹 🤍 🥳 😘 🐈 🌷 👩‍💻 👋🏽 🇨🇳 1️⃣';
  const {packets,end}=await turn(t,'openai-compatible',{reply:['ok'],reaction:'👋🏽'},
    {chat:privateThread(),app:{reactions}});
  const schema=packets[0].tools.find(t=>t.function.name===name).function.parameters;
  assert.deepEqual(schema.properties.reaction.enum,reactions.split(' ').filter(value=>value!=='invalid'));
  assert.equal(end.reply.reaction,'👋🏽');
});
