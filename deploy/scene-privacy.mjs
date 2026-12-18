import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const html=readFileSync('小手机.html','utf8');
const fn=html.slice(html.indexOf('async function generateMessageImage('),html.indexOf('async function generateAppImage('));
for(const [text,description] of [['验证码123456','验证码123456'],['temporary','1 2 3 4 5 6'],['Alice','ALICE'],['example','验证码１２３４５６']]){
 const message={text,author:'user'},state={messages:[message]};
 const run=Function('state','messages','eligibleChatContext','legacyStore','imageAPI','requestGlobalText','generateAppImage',fn+';return generateMessageImage')(state,()=>state.messages,()=>true,{},async()=>({activeId:'fixture'}),async()=>JSON.stringify({description}),()=>assert.fail('image provider called'));
 await assert.rejects(run(message,new AbortController().signal),/invalid_structured_output/);
}
console.log('4 privacy cases passed');
