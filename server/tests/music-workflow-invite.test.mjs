import assert from 'node:assert/strict';
import {test} from 'node:test';
import {withAppReply} from '../dist/core/app-replies.js';
import * as music from '../dist/core/music-chat-tools.js';
import {runWorkflowTool} from '../dist/core/workflow-tool.js';
import {TurnReads} from '../dist/core/workflow-reads.js';

const song={title:'Fixture Dawn',artist:'Fixture Lake'},reply='Listen with me?';
const search={id:'find',name:'search_shared_music',arguments:song};
const invite={id:'invite',name:'listen_invite',arguments:song};
const card={...invite,arguments:{...song,replyWithCard:reply}};
const tool=music.musicChatTools.find(t=>t.name===invite.name);
const direct=withAppReply({name:tool.name,description:tool.description,inputSchema:{properties:{}},
  validateArguments:args=>tool.input.safeParse(args).success},true,true);
const tools=[direct,{name:search.name,validateArguments:direct.validateArguments}];
const names=tools.map(t=>t.name);
async function run(plan,tracks,events,available=()=>names,status='pending_delivery'){
  const context={cache:new TurnReads(),budget:{remainingTools:()=>6},locks:()=>['music']};
  return runWorkflowTool(plan,context,tools,available,async calls=>calls.map(call=>{
    events.push([call.name,call.arguments]);
    return call.name===search.name?{status:'ok',tracks}:{status};
  }),new AbortController().signal,'Listen together');
}

test('empty music search stops a literal invitation but preserves a standalone lookup',async()=>{
  const events=[];
  const result=await run({steps:[search,invite],replyAfterSuccess:reply,replyIfUnavailable:'No match.'},[],events);
  assert.deepEqual(events,[[search.name,song]]);
  assert.equal(result,'No match.');
  const lookup=[];
  assert.ok(await run({steps:[search]},[],lookup));
  assert.deepEqual(lookup,[[search.name,song]]);
});

test('unique selection binds the verified song and checks live permission again',async()=>{
  const plan={steps:[{...search,select:{by:'title',order:'unique'}},{...invite,arguments:{},
    bind:['title','artist'].map(parameter=>({from:search.id,path:'selected.'+parameter,parameter}))}],replyAfterSuccess:reply};
  const events=[];
  assert.equal(await run(plan,[song],events),reply);
  assert.deepEqual(events,[[search.name,song],[invite.name,song]]);
  const denied=[];
  await assert.rejects(run(plan,[song],denied,()=>denied.length?[search.name]:names),{code:'app_tool_permission_denied'});
  assert.deepEqual(denied,[[search.name,song]]);
});

test('known songs prefer a direct invitation',()=>{
  assert.match(tool.description,/title and artist.*listen_invite directly/i);
});

test('only an unambiguous single invitation can move card text to the verified reply',async()=>{
  const plan={steps:[card]},events=[];
  const normalized=music.normalizeListenInvite(plan,tools);
  assert.deepEqual(normalized,{steps:[invite],replyAfterSuccess:reply});
  assert.deepEqual(plan.steps[0].arguments,{...song,replyWithCard:reply});
  assert.equal(await run(normalized,[],events),reply);
  assert.deepEqual(events,[[invite.name,song]]);
  assert.notEqual(await run(normalized,[],[],()=>names,'unavailable'),reply);
  await assert.rejects(run(normalized,[],[],()=>[]),{code:'invalid_tool_arguments'});
  assert.equal(music.normalizeListenInvite(plan,[]),plan);
  assert.equal(music.normalizeListenInvite(plan,[{...direct,validateArguments:()=>false}]),plan);
  for(const other of [
    {steps:[search,card]},...['replyAfterSuccess','replyIfUnavailable','replyIfFailed'].map(k=>({...plan,[k]:reply})),
    ...[{name:'song_share'},{when:[{}]},{select:{}},{bind:[{}]},
      ...[{artist:undefined},{artist:''},{title:''},{replyWithCard:'  '},{replyWithCard:42},
        {replyWithCard:'x'.repeat(16001)},{extra:true},{replyAfterSuccess:reply}].map(patch=>({
          arguments:{...card.arguments,...patch}
        }))].map(patch=>({steps:[{...card,...patch}]}))
  ])assert.equal(music.normalizeListenInvite(other,tools),other);
});
