import {test} from 'node:test';
import assert from 'node:assert/strict';
import {privateChatTools,allowsSharedReading} from '../dist/core/tool-selection.js';
const key='create_signed_note',tools=[{name:key}];
const sample=(text,prior=[])=>({current:{text},history:prior.map(text=>({role:'user',text}))});
test('A worry about forgetting is separate from refusal to record',()=>{
 for(const text of ['出门可别又忘了笔记本。','不想再忘记带借书卡了。','不要再忘了拿笔记本电脑。','我总会把借书证落家里。']){
   const context=sample(text);
   assert.deepEqual(privateChatTools(tools,context),tools,text);
   assert.ok(allowsSharedReading(context),text);
 }
});
test('Explicit and earlier refusals still close off actions',()=>{
 for(const text of ['别记录','可别又忘了，我说过不要记录','这件事要保密','别再往笔记本里面写了','不要再给我写备忘录','不想让你记','别再做这种事了']){
   assert.deepEqual(privateChatTools(tools,sample(text)),[],text);
   assert.deepEqual(privateChatTools(tools,sample('出门可别又忘了笔记本。',[text])),[],text);
   assert.equal(allowsSharedReading(sample(text)),false);
 }
});
