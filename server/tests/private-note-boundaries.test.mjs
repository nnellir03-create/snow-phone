import {test} from 'node:test';
import assert from 'node:assert/strict';
import {privateChatTools,allowsSharedReading,selectPrivateTools} from '../dist/core/tool-selection.js';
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

const read='read_notes',append='append_shared_note',position='read_shared_reading_position',bubble='leave_reading_bubble';
const library=[key,read,append,position,bubble];
function offered(text,{discovery=true,savedNotes=true,reading=true,prior=[],grants=library}={}){
  const input=sample(text,prior);
  if(reading)input.app={readingPosition:{title:'Synthetic shelf'}};
  const result=selectPrivateTools(grants.map(name=>({name})),input,{
    library:true,discovery,directory:discovery?[]:undefined,savedNotes
  }).tools.map(t=>t.name);
  assert.equal(new Set(result).size,result.length);
  return result;
}
for(const discovery of [true,false]){
  test('Live library choices can coexist across subjects and phrasing, discovery='+discovery,()=>{
    for(const text of ['备忘录里写了啥','笔记末尾补充一行','我忘带笔记本电脑了','Which chapter were we on?',
      '那段我仍然有点不明白。','What did the memo say?','日历里的事和我的笔记放一起说吧。']){
      const names=offered(text,{discovery});
      for(const tool of [read,append,position,bubble])assert.ok(names.includes(tool),text+' → '+tool);
    }
  });
  test('Library choices respect read-only limits and live targets, discovery='+discovery,()=>{
    for(const text of ['只读备忘录和共读','仅看笔记','Read-only, please.']){
      assert.deepEqual(offered(text,{discovery}).sort(),[read,position].sort(),text);
    }
    assert.deepEqual(offered('明天有空吗',{discovery,reading:false,savedNotes:false}),[key]);
    assert.deepEqual(offered('备忘录里写了什么',{discovery,grants:[append]}),[append]);
    assert.deepEqual(offered('继续',{discovery,grants:[]}),[]);
    for(const prior of ['不要记录这件事。','Keep this private.','不要再打开我的笔记。']){
      assert.deepEqual(offered('再说一遍。',{discovery,prior:[prior]}),[],prior);
    }
  });
}
