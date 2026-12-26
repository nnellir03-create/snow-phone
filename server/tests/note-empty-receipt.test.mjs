import assert from 'node:assert/strict';
import {test} from 'node:test';
import {renderReadResult} from '../dist/core/app-result-view.js';
import {privateChatTools,privateNoteIntent} from '../dist/core/tool-selection.js';

const user=text=>({role:'user',text});
const assistant=text=>({role:'assistant',text});
const tools=[{name:'create_signed_note'}];
const request='去图书馆之前怕又忘了，帮我留张小纸条吧，写“带上借书证”。';
const empty=current=>renderReadResult('search_shared_music',{status:'ok',tracks:[]},current);
const historyFor=first=>[first,
  user('我突然想起云朵汽水屋那首《柚子味的风铃》，很适合这个天气，想和你一起听。'),
  assistant('一起听吗？'),user('等等，先别放歌了，也别发邀请，我得接个电话。')];

for(const [text,history,control] of [
  [request,historyFor(assistant(empty('歌曲'))),historyFor(assistant('没有搜到歌曲'))],
  ['Write me a note to bring my library card.',
    [assistant(empty('music')),user("Don't play music.")],
    [assistant('No songs found.'),user("Don't play music.")]]
])test('Empty search is not a note proposal before a music refusal: '+text,()=>{
  const input={current:{text},history},original=structuredClone(input);
  assert.deepEqual(privateNoteIntent(text,history),privateNoteIntent(text,control));
  assert.deepEqual(privateChatTools(tools,input),tools);
  assert.deepEqual(privateChatTools([],input),[]);
  assert.deepEqual(input,original);
});

test('Real proposals, user text and privacy or ambiguous refusals retain their scope',()=>{
  const receipt=assistant(empty('歌曲'));
  for(const history of [
    historyFor(user(receipt.text)),
    historyFor(assistant(renderReadResult('read_notes',{status:'empty'},'备忘录'))),
    historyFor(assistant(renderReadResult('read_notes',{status:'empty'},'notes'))),
    historyFor(assistant('要不要我帮你记录下来？')),
    historyFor(assistant('没有可展示的记录。')),
    historyFor(assistant(receipt.text+'\n要写张备忘录吗？')),
    [assistant('Should I record this?'),user("Don't play music.")],
    [assistant(empty('music')),assistant('Should I write a note?'),user("Don't play music.")],
    ...['这件事要保密','别记录','别再这样了','算了','不要告诉别人'].map(text=>[receipt,user(text)])
  ]){
    assert.equal(privateNoteIntent(request,history)?.blocked,true,JSON.stringify(history));
    assert.deepEqual(privateChatTools(tools,{current:{text:request},history}),[]);
  }
});
