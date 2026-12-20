import {test} from 'node:test';
import assert from 'node:assert/strict';
import {privateSocialTools,privateChatTools} from '../dist/core/tool-selection.js';
import {chatProjection,conversationalForum} from '../dist/core/app-tool-policy.js';

function choose(text,prior=[],grant=true,validate=()=>true){
  const input={current:{text},history:prior.map(text=>({role:'user',text}))};
  const available=grant?[{name:'use_x_forum',validateArguments:validate}]:[];
  const selected=privateChatTools(available,input).map(tool=>chatProjection(tool,text,false));
  return privateSocialTools(available,selected,input,conversationalForum).find(t=>t.name==='use_x_forum');
}
const refresh={action:'refresh'};
const canRefresh=tool=>!!tool?.validateArguments(refresh);
const writes=[
  {action:'publish',text:'hello'},{action:'reply',postId:'p',text:'hello'},
  {action:'vote',postId:'p',option:0},{action:'like',postId:'p',enabled:true},
  {action:'repost',postId:'p',enabled:true},{action:'share',postId:'p'},
  {action:'follow',authorId:'a',enabled:true},{action:'delete_own',postId:'p'},
  {action:'profile',name:'A',bio:''},{action:'configure_feed',posts:1,comments:1,countries:[]}
];
test('Explicitly refreshing the fictional forum and then reading keeps the generation choice narrow',()=>{
  for(const text of ['刷新一下 X 论坛，看看有什么新鲜事。','请刷新论坛，看看新动态。','重新整理一下論壇，看看有什麼新消息。','Please refresh the forum and show what is new.']){
    const tool=choose(text);
    assert.ok(canRefresh(tool),text);
    assert.ok(tool.validateArguments({action:'browse',tab:'recommended'}));
    assert.ok(tool.validateArguments({action:'thread',postId:'p'}));
    assert.ok(!tool.validateArguments({...refresh,text:'extra'}));
    const schema=JSON.stringify(tool.inputSchema);
    assert.match(schema,/"refresh"/);assert.doesNotMatch(schema,/"(?:reply|publish|share|like|follow|vote|profile|repost|delete_own|configure_feed|imageDescription)"/);
    assert.match(tool.description,/separate model/i);
    assert.doesNotMatch(tool.description,/[^\x00-\x7f]/);
    for(const write of writes)assert.ok(!tool.validateArguments(write),write.action);
  }
});
test('Looking alone and explicit or recent refresh refusals never offer nested generation',()=>{
  for(const text of ['看看 X 论坛有什么新鲜事。','查看论坛里的回复。','看看有没有人提过刷新论坛。','只看看刚刷新的论坛。','先不刷新论坛，看看旧帖。','刷新一下论坛，先别刷新了。','请刷新论坛，改了，只看。','刷新论坛，看看，别再生成帖子。','Do not refresh the forum.','Please refresh the forum, read only.','Show a post that says "refresh the forum".']){
    assert.equal(canRefresh(choose(text)),false,text);
  }
  for(const prior of ['不要再刷新了。','只看论坛，禁止刷新。','别生成新的帖子。','Do not refresh.','不用发帖。']){
    assert.equal(canRefresh(choose('刷新一下 X 论坛，看看新帖子。',[prior])),false,prior);
    assert.equal(canRefresh(choose('刷新论坛。',[prior])),false,prior);
  }
});
test('Forum generation requires the original grant and the original validator',()=>{
  const text='刷新一下 X 论坛，看看有什么新鲜事。';
  assert.equal(choose(text,[],false),undefined);
  assert.ok(!canRefresh(choose(text,[],true,()=>false)));
  assert.ok(!canRefresh(choose('刷新论坛，看看私密的帖子。')));
  assert.ok(canRefresh(choose('刷新论坛。')));
  const ordinary=choose('傍晚的雨很安静。');
  assert.ok(ordinary?.validateArguments({action:'publish',text:'Sunset.'}));
  assert.equal(canRefresh(ordinary),false);
});
test('A quoted refresh, cancellation or data-only restriction stays a lookup',()=>{
  for(const text of ['刷新论坛是什么意思？我想看看解释。','刷新一下 X 论坛，看看，不用了。','刷新一下论坛，只使用已有帖子，看看回复。','刷新一下论坛，看看，算了。','Refresh the forum and show existing posts only.','Refresh the forum and show me what is new. Never generate new posts.']){
    assert.equal(canRefresh(choose(text)),false,text);
  }
});
