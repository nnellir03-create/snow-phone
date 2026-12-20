import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import Fastify from 'fastify';
import {AppToolPolicy,registerAppToolPolicy} from '../dist/core/app-tool-policy.js';

const calendar=['get_calendar_events','get_upcoming_events'];
const names=(policy,owner,ref)=>policy.definitions(owner,ref).map(tool=>tool.name);
function setup(){
  let now=0;
  const policy=new AppToolPolicy(()=>now);
  const owner={id:'synthetic-session',expiresAt:3_600_000};
  return {policy,owner,advance:ms=>{now+=ms;}};
}
function grant(policy,owner,ref,permission){
  return policy.confirm(owner,policy.challenge(owner,ref,permission).challengeId).reference;
}

test('default deny and exact calendar scope, independent of legacy permission flags',()=>{
  const {policy,owner}=setup();
  assert.deepEqual(names(policy,owner),[]);
  assert.throws(()=>policy.bind(owner,randomUUID(),'a'),{code:'app_tools_disabled'});
  policy.setEnabled(owner,true);
  const binding=policy.bind(owner,randomUUID(),'a');
  assert.deepEqual(names(policy,owner,{...binding,permissions:{3:true,7:true}}),[]);
  const granted=grant(policy,owner,binding,'calendar.read');
  assert.deepEqual(names(policy,owner,granted),calendar);
  policy.requireAllowed(owner,granted,calendar);
  for(const unavailable of ['get_couple_anniversary','get_shared_reading_progress','get_garden_status']){
    assert.throws(()=>policy.requireAllowed(owner,granted,[unavailable]),{code:'app_tool_permission_denied'});
  }
});

test('switches invalidate old paths and distinct roles and sessions never share a grant',()=>{
  const {policy,owner}=setup();
  policy.setEnabled(owner,true);
  const a=grant(policy,owner,policy.bind(owner,randomUUID(),'a'),'garden.read');
  const b=grant(policy,owner,policy.bind(owner,randomUUID(),'b'),'character.schedule.read');
  assert.deepEqual(names(policy,owner,a),['get_garden_status','get_garden_tasks']);
  assert.deepEqual(names(policy,owner,b),['get_character_schedule']);
  assert.deepEqual(names(policy,owner,{...a,roleRef:'b'}),[]);
  assert.deepEqual(names(policy,{...owner,id:'other'},a),[]);
  const replacement=policy.bind(owner,a.clientInstanceId,'b');
  assert.deepEqual(names(policy,owner,a),[]);
  assert.deepEqual(names(policy,owner,replacement),[]);
});

test('notes, reading and forum permissions are granted independently by role',()=>{
  const {policy,owner}=setup();
  policy.setEnabled(owner,true);
  let a=policy.bind(owner,randomUUID(),'a');
  const b=policy.bind(owner,randomUUID(),'b');
  a=grant(policy,owner,a,'notes.read');
  assert.deepEqual(names(policy,owner,a),['read_notes']);
  a=grant(policy,owner,a,'book.annotate');
  assert.deepEqual(names(policy,owner,a),['read_notes','leave_reading_bubble']);
  a=grant(policy,owner,a,'forum.use');
  assert.deepEqual(names(policy,owner,a),['read_notes','leave_reading_bubble','use_x_forum']);
  assert.deepEqual(names(policy,owner,b),[]);
  assert.equal(policy.validateArguments('use_x_forum',{action:'reply',postId:'fixture',text:'合成'}),true);
  assert.equal(policy.validateArguments('use_x_forum',{action:'reply',postId:'fixture',text:'合成',authorId:'self'}),false);
  assert.equal(policy.validateArguments('read_notes',{query:'合成',index:0,offset:0}),true);
  assert.equal(policy.validateArguments('read_notes',{query:'合成',write:true}),false);
});

test('one-time confirmation, stale challenges, expiry and restart fail closed',()=>{
  const {policy,owner,advance}=setup();
  policy.setEnabled(owner,true);
  const binding=policy.bind(owner,randomUUID(),'a');
  const first=policy.challenge(owner,binding,'calendar.read');
  const stale=policy.challenge(owner,binding,'garden.read');
  const ref=policy.confirm(owner,first.challengeId).reference;
  assert.throws(()=>policy.confirm(owner,first.challengeId),{code:'app_tool_challenge_invalid'});
  assert.throws(()=>policy.confirm(owner,stale.challengeId),{code:'app_tool_challenge_invalid'});
  assert.deepEqual(names(new AppToolPolicy(()=>0),owner,ref),[]);
  const late=policy.challenge(owner,ref,'garden.read');
  advance(60_000);
  assert.throws(()=>policy.confirm(owner,late.challengeId),{code:'app_tool_challenge_invalid'});
  advance(840_000);
  assert.deepEqual(names(policy,owner,ref),calendar);
  advance(owner.expiresAt-900_000);
  assert.deepEqual(names(policy,owner,ref),[]);
  assert.throws(()=>policy.requireAllowed(owner,ref,calendar),{code:'app_tool_binding_invalid'});
});

test('revocation and global off invalidate prior execution and continuation checks',()=>{
  const {policy,owner}=setup();
  policy.setEnabled(owner,true);
  const a=grant(policy,owner,policy.bind(owner,randomUUID(),'a'),'calendar.read');
  const b=grant(policy,owner,policy.bind(owner,randomUUID(),'b'),'garden.read');
  const challenge=policy.challenge(owner,a,'character.schedule.read');
  const revoked=policy.revoke(owner,a,'calendar.read');
  assert.deepEqual(names(policy,owner,revoked),[]);
  assert.throws(()=>policy.requireAllowed(owner,a,calendar),{code:'app_tool_binding_invalid'});
  assert.throws(()=>policy.confirm(owner,challenge.challengeId),{code:'app_tool_challenge_invalid'});
  policy.setEnabled(owner,false);
  policy.setEnabled(owner,true);
  assert.deepEqual(names(policy,owner,b),[]);
});

test('releasing a binding invalidates concurrent revisions without touching a replacement',()=>{
  const {policy,owner}=setup();
  policy.setEnabled(owner,true);
  const original=policy.bind(owner,randomUUID(),'a');
  const latest=grant(policy,owner,original,'calendar.read');
  policy.unbind(owner,original);
  assert.deepEqual(names(policy,owner,latest),[]);
  const replacement=grant(policy,owner,policy.bind(owner,original.clientInstanceId,'b'),'calendar.read');
  policy.unbind(owner,original);
  assert.deepEqual(names(policy,owner,replacement),calendar);
});

test('authorization API rejects forged permission fields and unapproved scope values',async t=>{
  const owner={id:'synthetic-session',expiresAt:Date.now()+60_000};
  const app=Fastify();
  t.after(()=>app.close());
  const policy=registerAppToolPolicy(app,{authorizedSession:()=>owner});
  const post=(path,payload)=>app.inject({method:'POST',url:'/api/v1/b2/app-tools'+path,payload});
  policy.setEnabled(owner,true);
  const clientInstanceId=randomUUID();
  assert.equal((await post('/bindings',{clientInstanceId,roleRef:'a',permissions:{calendar:true}})).statusCode,400);
  const response=await post('/bindings',{clientInstanceId,roleRef:'a'});
  assert.equal(response.statusCode,200);
  const ref=response.json();
  for(const permission of ['couple.anniversary.read','reading.progress.read','garden.write']){
    assert.equal((await post('/permissions/challenges',{reference:ref,permission})).statusCode,400);
  }
  assert.deepEqual(names(policy,owner,ref),[]);
});

test('refresh restores all nine grants with their original expiry and invalidates the previous page',async t=>{
  const {owner}=setup();
  const app=Fastify();
  t.after(()=>app.close());
  const current={id:owner.id,expiresAt:Date.now()+60_000};
  let requestOwner=current;
  const policy=registerAppToolPolicy(app,{authorizedSession:()=>requestOwner});
  const post=(path,payload)=>app.inject({method:'POST',url:'/api/v1/b2/app-tools'+path,payload});
  const identity={clientInstanceId:randomUUID(),roleRef:'a'};
  policy.setEnabled(current,true);
  let original=policy.bind(current,identity.clientInstanceId,identity.roleRef);
  const scopes=['calendar.read','character.schedule.read','garden.read','music.control','wallet.gift','phone.inspect','notes.read','book.annotate','forum.use'];
  const expected={};
  for(const scope of scopes){
    const grant=policy.confirm(current,policy.challenge(current,original,scope).challengeId);
    original=grant.reference;
    expected[scope]=grant.expiresAt;
  }
  const allowed=names(policy,current,original);
  assert.equal(allowed.length,11);
  const paused=await post('/bindings/suspend',original);
  assert.equal(paused.statusCode,200,paused.body);
  assert.deepEqual(names(policy,current,original),[]);
  assert.equal((await post('/bindings/resume',{...identity,roleRef:'b'})).json().reference,null);
  requestOwner={...current,id:'other-session'};
  assert.equal((await post('/bindings/resume',identity)).json().reference,null);
  requestOwner=current;
  const restored=(await post('/bindings/resume',identity)).json();
  assert.deepEqual(restored.permissions,expected);
  assert.notEqual(restored.reference.bindingId,original.bindingId);
  assert.deepEqual(names(policy,current,restored.reference),allowed);
  await post('/bindings/suspend',original);
  assert.deepEqual(names(policy,current,restored.reference),allowed);
  const revoked=policy.revoke(current,restored.reference,'wallet.gift');
  assert.equal((await post('/bindings/resume',identity)).json().permissions['wallet.gift'],undefined);
  assert.deepEqual(names(policy,current,revoked),[]);
  policy.setEnabled(current,false);
  assert.equal((await post('/bindings/resume',identity)).json().reference,null);
});

test('restoring a page does not extend the original grant expiry',()=>{
  const {policy,owner,advance}=setup();
  policy.setEnabled(owner,true);
  const initial=grant(policy,owner,policy.bind(owner,randomUUID(),'a'),'calendar.read');
  advance(899_999);
  const restored=policy.resume(owner,initial.clientInstanceId,'a');
  assert.equal(restored.permissions['calendar.read'],owner.expiresAt);
  advance(1);
  assert.deepEqual(names(policy,owner,restored.reference),calendar);
  advance(owner.expiresAt-900_000);
  assert.deepEqual(names(policy,owner,restored.reference),[]);
  assert.equal(policy.resume(owner,initial.clientInstanceId,'a').reference,null);
});

test('PRIVATE confirmed grants survive 15 minutes and a new login but never a revocation',async()=>{
  const {ProfileRepository}=await import('../dist/business/profile-repository.js');
  const repo=new ProfileRepository(':memory:');
  try{
    repo.import('a'.repeat(64),[],[],{});
    repo.save('char','a',0,{name:'A'},randomUUID(),randomUUID());
    let now=1;
    const create=()=>new AppToolPolicy(()=>now,false,undefined,undefined,repo.appGrants());
    const first=create(),user={id:'first',expiresAt:3600000};
    first.setEnabled(user,true);
    const ref=grant(first,user,first.bind(user,randomUUID(),'a'),'calendar.read');
    const expected=[...calendar,'create_calendar_event','read_relationship_date'].sort();
    now+=901000;
    assert.deepEqual(names(first,user,ref).sort(),expected);
    const reboot=create(),second={id:'second',expiresAt:7200000};
    assert.equal(reboot.resume(second,randomUUID(),'b').reference,null);
    const active=reboot.resume(second,randomUUID(),'a').reference;
    assert.deepEqual(names(reboot,second,active).sort(),expected);
    const other=reboot.resume(user,randomUUID(),'a').reference;
    reboot.revoke(second,active,'calendar.read');
    assert.deepEqual(names(reboot,user,other),[]);
    assert.equal(create().resume(second,randomUUID(),'a').reference,null);
    now=user.expiresAt;
    assert.deepEqual(names(first,user,ref),[]);
  }finally{repo.close()}
});

test('PRIVATE contextual operations use only the chosen role and the corresponding grant',async()=>{
  const {ProfileRepository}=await import('../dist/business/profile-repository.js');
  const repo=new ProfileRepository(':memory:');
  try{
    repo.import('a'.repeat(64),[],[],{});
    repo.save('char','a',0,{name:'A'},randomUUID(),randomUUID());
    const store=repo.appGrants(),policy=new AppToolPolicy(()=>1,false,undefined,undefined,store);
    const owner={id:'test',expiresAt:3600000};
    policy.setEnabled(owner,true);
    let ref=policy.bind(owner,randomUUID(),'a');
    for(const [scope,tools] of Object.entries({
      'calendar.read':['create_calendar_event','read_relationship_date'],
      'notes.read':['create_signed_note','append_shared_note','read_notes'],
      'garden.read':['tend_shared_plant'],
      'character.schedule.read':['read_character_diary'],
      'book.annotate':['read_shared_reading_position'],
      'moments.publish':['publish_character_moment','read_visible_moments'],
      'moments.user.publish':['draft_user_moment'],
      'moments.user.reply':['draft_user_reply'],
      'theme.change':['change_chat_theme']
    })){
      ref=grant(policy,owner,ref,scope);
      for(const tool of tools)assert.ok(names(policy,owner,ref).includes(tool),tool);
      ref=policy.revoke(owner,ref,scope);
      assert.deepEqual(names(policy,owner,ref),[]);
    }
    ref=grant(policy,owner,ref,'notes.read');
    policy.setEnabled(owner,false);
    assert.deepEqual(store.read('a'),[]);
  }finally{repo.close()}
});

test('PRIVATE defaults are opt-in, apply only to new roles and are cleared by master off',async()=>{
  const {ProfileRepository}=await import('../dist/business/profile-repository.js');
  const repo=new ProfileRepository(':memory:');
  try{
    repo.import('b'.repeat(64),[],[],{});
    const store=repo.appGrants(),create=id=>repo.save('char',id,0,{name:id},randomUUID(),randomUUID());
    create('a');
    assert.throws(()=>store.defaults(['wallet.gift']));
    store.defaults(['garden.read']);
    create('b');
    assert.deepEqual(store.read('a'),[]);
    assert.deepEqual(store.read('b'),['garden.read']);
    store.remove();
    create('c');
    assert.deepEqual(store.read('b'),[]);
    assert.deepEqual(store.read('c'),[]);
  }finally{repo.close()}
});

test('PRIVATE cross-device spending revocation blocks a still-open page',()=>{
 const scopes=new Set(['wallet.gift','shopping.order','takeout.order']);
 const policy=new AppToolPolicy(()=>1,false,undefined,undefined,{read:()=>[...scopes]});
 const owner={id:'simulation',expiresAt:3600000};
 const ref=policy.resume(owner,randomUUID(),'a').reference;
 for(const [scope,key] of [['wallet.gift','give_user_simulated_money'],['shopping.order','place_shopping_order'],['takeout.order','place_takeout_order']]){
   policy.requireAllowed(owner,ref,[key]);
   scopes.delete(scope);
   assert.throws(()=>policy.requireAllowed(owner,ref,[key]),{code:'app_tool_permission_denied'});
 }
});

test('PRIVATE cross-device revocation removes all tools derived from the former parent permission',()=>{
 const scopes=new Set(['calendar.read','phone.inspect','character.schedule.read','moments.publish','moments.user.publish',
   'moments.user.reply','theme.change','forum.use','notes.read','wallet.gift','garden.read','book.annotate','music.control','shopping.order','takeout.order']);
 const policy=new AppToolPolicy(()=>1,false,undefined,undefined,{read:()=>[...scopes]});
 const owner={id:'private-test',expiresAt:3600000};
 const ref=policy.resume(owner,randomUUID(),'a').reference;
 const before=names(policy,owner,ref);
 for(const key of ['read_daily_checkins','draft_user_reply','change_chat_theme','use_x_forum','inspect_phone_app','create_calendar_event']){
   assert.ok(before.includes(key),key);
 }
 scopes.clear();
 assert.deepEqual(names(policy,owner,ref),[]);
 for(const name of before)assert.throws(()=>policy.requireAllowed(owner,ref,[name]),{code:'app_tool_permission_denied'});
});
