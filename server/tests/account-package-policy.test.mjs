import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {AppToolPolicy} from '../dist/core/app-tool-policy.js';
import {BrowserToolBridge} from '../dist/core/browser-tool-bridge.js';

test('Only the account MCP bridge expands parent grants, checks execution and refreshes revocation',()=>{
  const permissions=['shopping.order','game.play','takeout.order','garden.read','book.annotate','music.control','notes.read'];
  const owner={id:randomUUID(),expiresAt:Date.now()+3600000};
  const grants={accountTools:true,read:role=>role==='a'?permissions:[]};
  const policy=new AppToolPolicy(Date.now,false,undefined,undefined,grants);
  const {reference}=policy.resume(owner,randomUUID(),'a');
  assert.ok(reference);
  assert.ok(!policy.definitions(owner,reference).some(t=>t.name==='song_share'));
  const bridge=new BrowserToolBridge(policy);
  const {connectionId}=bridge.register(owner,reference);
  const turn=bridge.begin(owner,connectionId,{mcp:true,turnId:randomUUID(),attemptId:randomUUID()},new AbortController().signal,async()=>{});
  const names=turn.beforeRound();
  for(const name of ['read_takeout_orders','read_shopping_orders','search_signed_notes','listen_invite','read_shared_discussion',
    'get_couple_overview','keep_message','comment_garden_harvest','song_share','invite_star_trail']){
    assert.ok(names.includes(name),'missing '+name);
  }
  assert.equal(policy.validateArguments('song_share',{role:'b'}),false);
  assert.equal(policy.authorize(owner,reference,'song_share',{}).risk,3);
  permissions.splice(permissions.indexOf('music.control'),1);
  assert.throws(()=>policy.requireAllowed(owner,reference,['song_share']));
  assert.ok(!turn.beforeRound().includes('song_share'));
  bridge.cancel(owner,connectionId);
});

import {callOutreach} from '../dist/core/sense-tool.js';
import {mock} from './sdk-provider.mjs';
import {chatSelections} from '../dist/core/app-mcp.js';

test('The game invitation is selectable without a move and excludes a simultaneous voice call',async()=>{
  const packets=[],choices=[];
  const text=await callOutreach({url:new URL('https://example.test/v1'),model:'fixture',key:'test-only',stream:false,signal:AbortSignal.timeout(5000),
    transport:async(url,req)=>{
      const index=packets.length,step=[{name:'use_package',args:{packages:['game','calls']}},{name:'invite_amber',args:{}}][index];
      packets.push(JSON.parse(req.body.toString()));
      return new Response(mock('openai-compatible',false,!!step,false,{...step,id:'step'+index,text:'done'}));
    },onProgress(){},onHeaders(){}},undefined,undefined,{voice:()=>choices.push('voice'),bar:()=>choices.push('game')});
  assert.equal(text,'done');
  assert.deepEqual(choices,['game']);
  assert.equal(packets.length,3);
  assert.ok(!packets[2].tools?.some(t=>['invite_amber','start_voice_call'].includes(t.function.name)));
});

test('Communication choices require an eligible feature and cannot select a different character',()=>{
  assert.deepEqual(chatSelections(),[]);
  const defs=chatSelections('❤️ 👎 👍',true,true);
  assert.deepEqual(defs.map(d=>d.name),['invite_amber','react_to_message','change_character_avatar']);
  for(const definition of defs)assert.equal(definition.validateArguments({role:'b'}),false);
  assert.ok(defs[1].validateArguments({reaction:'👍'}));
  assert.ok(!defs[1].validateArguments({reaction:'🔥'}));
  assert.ok(defs[2].validateArguments({imagePrompt:'A blue flower'}));
});
