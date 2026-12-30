import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {memoryFixture} from './memory-15-fixture.mjs';
import {localMemoryOnly} from '../dist/core/tool-selection.js';

const instructions=[
  'On-device search only. Where did I park the orange car?',
  'Keep all searches on this phone. Where did I park the orange car?',
  '只查手机里的记忆，橙色汽车停在哪里？',
  '不要把我的问题上传到云端，橙色汽车停在哪里？',
  '不要将问题发送到外部服务，橙色汽车停在哪里？',
  'Do not send my query to a third party. Where did I park the orange car?',
  'Keep this search on my device.', 'Keep this on my phone.', '别用云端。', '不要走第三方服务。',
  'Don’t share any of these search terms with external providers.',
  '只在这台设备上查找橙色汽车。','请别把检索词交给第三方。','不要将我的检索内容上传。'
];
for(const text of instructions)test('The original device boundary survives a rewritten role query • '+text,async t=>{
  const calls=[];
  const f=memoryFixture(t,{account:true,encoder:{version:'local-boundary',dimensions:2,async encode(input){
    calls.push(input);
    return input.map(()=>new Float32Array([1,0]));
  }}});
  f.configure({automaticRecall:true,read:true,retrieve:true,vectorPolicy:'smart',
    hybrid:{enabled:true,lexical:10,tags:0,links:.4,semantic:1,scale:'operit'}});
  const content='My orange car is parked in bay seven. 橙色汽车停在七号车位。';
  await f.action({action:'writeNote',request:randomUUID(),title:'Parking',content,category:3,folder:'',tags:[]});
  await f.action({action:'indexBatch'});
  assert.ok(calls.length);
  calls.length=0;
  const message=f.add(text,{hours:0,extra:{author:'user'}});
  const tool=f.service.openTools('owner',{...f.ref,message},message,randomUUID());
  if(tool?.has('recall_character_memory')){
    const data=await tool.use({name:'recall_character_memory',arguments:{query:'orange'}},AbortSignal.timeout(3000));
    assert.deepEqual(calls,[]);
    assert.ok(data.items.some(item=>item.content===content));
  }else assert.match(text,/Don’t share/);
  assert.equal(localMemoryOnly(text),true);
});

test('A device or an outside provider as a conversation topic does not itself restrict retrieval',()=>{
  for(const text of ['Where did I leave my phone?','I use my phone to check the weather.',
    'A third party rented the car.','Where is the local library?','I keep photos on my phone.',
    '我把手机放在车上了。','第三方服务什么时候上线？','我想找本地的咖啡馆。'])
    assert.equal(localMemoryOnly(text),false,text);
});
