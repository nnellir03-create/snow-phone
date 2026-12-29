import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
const page={crypto,TextEncoder,window:new EventTarget(),Image:class {async decode(){}}};
runInNewContext(readFileSync('frontend/images.js','utf8'),page);
for(const [text,description] of [['example','A note shows 123/456'],['example','A card displays 123,456'],['李明','A portrait of 李明'],['sun','Sunset on a lake'],['验证码123456','验证码123456'],['temporary','1 2 3 4 5 6'],['Alice','ALICE'],['example','验证码１２３４５６']]){
 const message={text,role:'a',author:'user'},state={messages:[message],roles:[{id:'a'}],settings:{}};
 const {generateMessageImage:run}=page.createImages({
   state,legacyStore:{requireVersion(){}},pageWrites:{},messages:()=>state.messages,eligibleChatContext:()=>true,
   uuid:()=>crypto.randomUUID(),appToolGranted:new Map(),toolBindingApi:{},modelClient:()=>null,
   coreModelRequest:async()=>({activeId:'fixture'}),pic:value=>value==='ok',archiveModelOutput:async()=>{},
   requestGlobalText:async(_scene,_input,_signal,receipt)=>{
     receipt({requestId:'synthetic'});
     return JSON.stringify({description});
   },
   imageAPI:async path=>{
     if(path==='/settings')return {activeId:'fixture',revision:1};
     assert.equal(path,'/generate');
     return text==='sun'?{image:'ok'}:assert.fail('image provider called');
   }
 });
 if(text==='sun')assert.equal(await run(message,new AbortController().signal),'ok');
 else await assert.rejects(run(message,new AbortController().signal),/invalid_structured_output/);
}
console.log('8 privacy cases passed');
