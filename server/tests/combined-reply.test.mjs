import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createB2} from '../dist/b2/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';
import {mock} from './sdk-provider.mjs';

const name='finish_private_reply';
const prompt={reply:['好呀','那晚上见'],reaction:'❤️',insights:{thought:'开心',perspective:null,wish:'明天见'}};
async function turn(t,protocol,args,options={}){
  const repository=new ConfigRepository(':memory:');
  const base='https://provider.example/v1/',port=8765,bootstrap='synthetic_combined_test_only_001';
  repository.approve(base,0);
  const id=repository.save({base,key:'fixture-key',label:'Synthetic',model:'test',protocol,parameters:{}},1);
  repository.activate(id,2);
  const packets=[];
  let active=true;
  const transport=async(_url,input)=>{
    packets.push(JSON.parse(input.body.toString()));
    if(options.revoke)active=false;
    const request=options.steps?.[packets.length-1]??{name,args};
    let body=mock(protocol,true,!options.plain,false,{...request,id:'op'+packets.length,text:JSON.stringify(args)});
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
      options.memory,...Array(17).fill(undefined),/* accountActive */()=>active);
  }}});
  t.after(()=>app.close());
  const host='127.0.0.1:'+port,origin='http://'+host;
  const open=await app.inject({method:'POST',url:'/api/v1/b2/session',headers:{host,origin,authorization:'Bearer '+bootstrap}});
  assert.equal(open.statusCode,200);
  const headers={host,origin,cookie:open.headers['set-cookie'].split(';')[0],'x-snow-csrf':open.json().csrf};
  const response=await app.inject({method:'POST',url:'/api/v1/b2/private-chat',headers,payload:{
    ...(options.memory&&{memory:{channel:randomUUID(),binding:randomUUID(),message:'msg'}}),
    stream:true,turnId:randomUUID(),attemptId:randomUUID(),personal:{mcp:true,nativeMedia:true},
    input:{current:{text:options.text??'晚上见'},history:[],app:options.app??{reactions:'❤️ 👍',media:'voice,image'}},
    context:{maxReplies:2}
  }});
  assert.equal(response.statusCode,200,response.body);
  const frames=response.body.trim().split(/\n\n/).map(f=>JSON.parse(f.split('data: ')[1]));
  const end=frames.at(-1);
  assert.match(JSON.stringify(packets[0]),/use_package|finish_private_reply|Use the offered tools/);
  return {packets,end,frames};
}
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
  test('Combined reply rejects '+label+' without retry or delivery',async t=>{
    const {end,packets}=await turn(t,'openai-compatible',{...prompt,...patch},options);
    assert.equal(end.code,options?.revoke?'configuration_changed':options?.steps?'tool_not_registered':'invalid_tool_arguments');
    assert.equal(end.reply,undefined);
    assert.equal(packets.length,options?.steps?2:1);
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
    openTools:()=>({definitions:[],verify(){},available:()=>[],has:()=>false,canCorrect:()=>false,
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
