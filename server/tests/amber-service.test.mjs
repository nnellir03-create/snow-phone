import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import snapshot from '../../storage/snapshot.js';
import {AmberService} from '../dist/business/amber.js';
import {defaultConfig,defaultRules,defaultTones} from '../dist/business/amber-engine.js';
import {backupLibrary} from '../dist/business/library-backup.js';
import {importCandidate} from '../dist/business/migration-audit.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {recoverGeneration,replayFrozen} from '../dist/business/recovery.js';

const minute=60000;
const stale={status:409,code:'amber_stale'};

function account(t){
  const repo=new ProfileRepository(':memory:');
  t.after(()=>repo.close());
  const roles=['a','b'].map((id,ordinal)=>({legacyId:JSON.stringify(id),row:{kind:'char',id,ordinal,revision:1,
    payload:JSON.stringify({id,name:'Fixture '+id,permissions:{0:true}})}}));
  repo.import(randomUUID(),roles,[],{},{messages:[],calls:[],issues:[],summary:{}});
  let at=1780000000000;
  const now=()=>at;
  const device=()=>new AmberService(repo,now);
  const service=device();
  const read=(role='a')=>service.execute({role,action:{type:'read'}});
  const request=(action,role='a')=>({role,action,version:read(role).version,operationId:randomUUID()});
  const run=(action,role)=>service.execute(request(action,role));
  const append=(properties,role='a')=>{
    const profile={id:randomUUID(),text:'Synthetic message',turnId:randomUUID(),createdAt:now(),author:'user',...properties};
    repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id:profile.id,profile}]});
    return profile;
  };
  const revoke=(id,role='a')=>repo.conversations.saveMessages(role,randomUUID(),
    {action:'edit',target:{id,revision:1},patch:{revoked:true}});
  const ordinary=(msg,role='a',client=service)=>client.snapshot(role,msg.turnId,'private',undefined,msg.id,msg.text);
  const actionTurn=(card,role='a',client=service)=>client.gameSnapshot(role,card.sessionId,card.id,card.turnId,card.text);
  const appendAction=(card,role='a')=>append({id:card.id,turnId:card.turnId,kind:'amber',text:card.text,amberCard:card},role);
  const deliver=(card,role='a')=>append({author:'char',kind:card.origin==='proactive'?'proactive':'text',
    id:card.origin==='proactive'?card.turnId:randomUUID(),text:card.text,turnId:card.turnId,attemptId:randomUUID(),amberCard:card},role);
  return {repo,service,device,now,tick:delta=>{at+=delta},read,request,run,append,appendAction,revoke,ordinary,actionTurn,deliver};
}

test('A bar conversation saves one original turn, settles bubbles once, and isolates both directions',t=>{
  const ctx=account(t);
  const text='  酒吧的第一句话 🌙\n保持原样  ';
  const say={type:'say',text,turnId:randomUUID()};
  assert.throws(()=>ctx.run(say),stale);
  const session=ctx.run({type:'start'}).active.id;
  const command=ctx.request(say);
  const {card}=ctx.service.execute(command);
  assert.equal(card.text,text);
  assert.equal(card.author,'user');
  assert.equal(card.sessionId,session);
  assert.deepEqual(ctx.device().execute(command).card,card);
  assert.throws(()=>ctx.run(say),stale);
  const bind=(role='a',id=session,turn=say.turnId,original=text)=>
    ctx.device().gameSnapshot(role,id,card.id,turn,original);
  assert.equal(bind('b'),undefined);
  assert.equal(bind('a',randomUUID()),undefined);
  assert.equal(bind('a',session,randomUUID()),undefined);
  assert.equal(bind('a',session,say.turnId,text.trim()),undefined);
  const first=bind(),second=bind();
  assert.equal(first.event,'say');
  assert.deepEqual(first.history,[]);
  assert.equal(first.canInvite,false);
  assert.equal(first.invite(),undefined);
  assert.equal(ctx.repo.db.prepare('SELECT count(*) n FROM messages').get().n,0);
  const privateLine=ctx.append({text:'私聊独有的消息'});
  assert.equal(first.current(),true);
  assert.equal(JSON.stringify(first).includes(privateLine.text),false);
  assert.deepEqual(ctx.read().active.messageIds,[]);
  const replies=['  第一条回复  ','第二条回复'];
  assert.throws(()=>first.settle('react',['part','  ']),stale);
  assert.equal(ctx.read().events.length,2);
  assert.equal(first.settle('react',replies).settled,true);
  assert.throws(()=>second.settle('react',['重复']),stale);
  assert.equal(bind(),undefined);
  assert.equal(ctx.repo.db.prepare('SELECT count(*) n FROM messages').get().n,1);
  assert.deepEqual(ctx.read().events.map(e=>e.type),['start','say','reply','reply']);
  assert.deepEqual(ctx.read().events.slice(-2).map(e=>[e.author,e.source,e.text]),replies.map(s=>['char',card.id,s]));
  const next=ctx.run({type:'say',text:'第二轮',turnId:randomUUID()}).card;
  const turn=ctx.service.gameSnapshot('a',session,next.id,next.turnId,next.text);
  assert.deepEqual(turn.history,[{role:'user',text},...replies.map(text=>({role:'assistant',text}))]);
  assert.equal(JSON.stringify(turn.context.recentEvents).includes('第一条回复'),false);
  const end=ctx.request({type:'end'});
  const closed=ctx.service.execute(end);
  assert.equal(closed.card.sessionId,session);
  assert.equal(closed.card.drinks,0);
  assert.equal(closed.card.interactions,2);
  assert.equal(closed.card.bar,defaultConfig.bar);
  assert.equal(closed.card.startedAt,closed.history[0].startedAt);
  assert.deepEqual(ctx.service.execute(end).card,closed.card);
  assert.throws(()=>turn.settle('react',['late']),stale);
  assert.deepEqual(ctx.read().history[0].messageIds,[]);
  assert.equal(ctx.read().history[0].events.filter(e=>e.type==='end').length,1);
  assert.deepEqual(ctx.read('b').history,[]);
  for(const snapshot of [ctx.ordinary(privateLine),ctx.service.snapshot('a',randomUUID(),'proactive')]){
    assert.doesNotMatch(JSON.stringify(snapshot.context),/第一条回复|第二轮|第一句话|recentEvents|currentEvent/);
  }
});

test('Ordinary private replies survive same-table events, but not a close, new turn, or changed access',t=>{
  const ctx=account(t);
  ctx.run({type:'start'});
  const sent=ctx.append({text:'Private reply in progress'});
  const reply=ctx.ordinary(sent),outreach=ctx.service.snapshot('a',randomUUID(),'proactive');
  assert.equal(reply.canInvite,false);
  const line=ctx.run({type:'say',text:'A separate bar turn',turnId:randomUUID()}).card;
  assert.equal(reply.current(),true);
  assert.equal(outreach.current(),false);
  ctx.actionTurn(line).settle('react',['Still here']);
  assert.equal(reply.current(),true);
  const order=ctx.run({type:'serve',id:9}).card;
  ctx.actionTurn(order).settle('drink',['Cheers']);
  assert.equal(reply.current(),true);
  assert.equal(reply.invite(),undefined);
  assert.doesNotMatch(JSON.stringify(reply.context),/A separate bar turn|Still here|Cheers/);
  const next=ctx.append({text:'New user turn'});
  assert.equal(reply.current(),false);
  const beforeChange=ctx.ordinary(next);
  ctx.run({type:'configure',scope:'role',patch:{bar:'Changed'}});
  assert.equal(beforeChange.current(),false);
  const beforeClose=ctx.ordinary(next);
  ctx.run({type:'end'});
  assert.equal(beforeClose.current(),false);
  ctx.run({type:'start'});
  assert.equal(beforeClose.current(),false);
  const beforeEdit=ctx.ordinary(next);
  ctx.repo.save('char','a',1,{permissions:{0:false}},randomUUID(),'revoke');
  assert.equal(beforeEdit.current(),false);
});

test('Amber account and character journals isolate identical IDs, operations and messages',t=>{
  const one=account(t),two=account(t);
  const command=one.request({type:'start'});
  const first=one.service.execute(command);
  const same=one.device().execute(command);
  assert.equal(same.active.id,first.active.id);
  assert.equal(same.events.length,1);
  assert.equal(one.read('b').active,undefined);
  assert.equal(two.read('a').active,undefined);
  assert.notEqual(two.service.execute(command).active.id,first.active.id);
  assert.throws(()=>one.service.execute({...command,role:'b'}),stale);
  assert.throws(()=>one.service.execute({...command,action:{type:'end'}}),stale);
  assert.throws(()=>one.read('unknown'),{status:404,code:'business_role_missing'});
  const order=one.run({type:'serve',id:9}).card;
  assert.equal(one.service.snapshot('a',order.turnId,'private',order.id,order.id,order.text),undefined);
  assert.equal(one.actionTurn(order,'b'),undefined);
  assert.equal(two.actionTurn(order),undefined);
  one.actionTurn(order).settle('drink',['Cheers']);
  assert.equal(one.read().game.level,2.5);
  assert.equal(two.read().game.level,0);
  assert.equal(one.read('b').game.level,0);
  assert.deepEqual(two.read().active.messageIds,[]);
  assert.deepEqual(one.read().active.messageIds,[]);
  assert.equal(one.read().active.events.at(-1).source,order.id);
  assert.equal(one.repo.db.prepare('SELECT count(*) n FROM messages').get().n,0);
  assert.deepEqual(one.read('b').events,[]);
});

test('Amber shared settings and per-role overrides merge per field, revert and reject stale saves atomically',t=>{
  const one=account(t),two=account(t);
  const config=(scope,patch,role)=>one.run({type:'configure',scope,patch},role);
  const outdated=one.request({type:'configure',scope:'role',patch:{bar:'Stale'}},'b');
  const rules='  first \n第二行  ',tone2='晚风  ⋆  ',name='梅雨';
  config('default',{bar:'Shared',rules});
  assert.throws(()=>one.device().execute(outdated),stale);
  config('role',{tone2,drink2:{...defaultConfig.drink2,name}});
  config('default',{bar:'Shared 2',tone2:'Shared tone',drink2:{...defaultConfig.drink2,name:'Ocean'}},'b');
  const a=one.read(),b=one.read('b');
  assert.equal(a.config.bar,'Shared 2');
  assert.deepEqual(a.defaults,b.config);
  assert.equal(a.config.rules,rules);
  assert.equal(a.config.tone2,tone2);
  assert.equal(a.config.drink2.name,name);
  assert.equal(b.config.drink2.name,'Ocean');
  assert.deepEqual(two.read().config,defaultConfig);
  config('role',{tone2:null});
  assert.equal(one.read().config.tone2,'Shared tone');
  assert.equal(one.read().config.drink2.name,name);
  config('role',{drink2:null});
  assert.deepEqual(one.read().overrides,{});
  config('default',{tone2:null,bar:null,rules:null,drink2:null});
  assert.deepEqual(one.read().config,defaultConfig);
  assert.deepEqual(one.read('b').config,defaultConfig);
  const before=one.read().version;
  for(const patch of [{bar:'x',drink9:defaultConfig.drink3},{bar:'x',privateData:'invalid'},{bar:'x',dare:''}]){
    assert.throws(()=>config('role',patch),{code:'invalid_request'});
  }
  assert.equal(one.read().version,before);
  assert.deepEqual(one.read().config,defaultConfig);
});

test('Amber pending service is bound to the saved game message, one decision and the original round',t=>{
  const ctx=account(t);
  ctx.run({type:'start'});
  const command=ctx.request({type:'serve',id:9});
  const order=ctx.service.execute(command).card;
  assert.equal(ctx.service.snapshot('a',order.turnId,'private',order.id,order.id,order.text),undefined);
  assert.equal(ctx.read().game.level,0);
  assert.equal(ctx.actionTurn({...order,id:randomUUID()}),undefined);
  assert.equal(ctx.actionTurn({...order,text:'Changed text'}),undefined);
  assert.equal(ctx.actionTurn({...order,turnId:randomUUID()}),undefined);
  const first=ctx.actionTurn(order),second=ctx.actionTurn(order,'a',ctx.device());
  assert.equal(first.event,'drink');
  assert.equal(first.context.rules,defaultRules);
  assert.equal(first.context.tone,defaultTones[0]);
  assert.equal(first.canInvite,false);
  assert.throws(()=>ctx.run({type:'dice',bet:'drink'}),stale);
  assert.throws(()=>first.settle('react',['Reaction']),stale);
  assert.equal(first.settle('drink',['Cheers']).level,2.5);
  assert.equal(second.current(),false);
  assert.throws(()=>second.settle('drink',['Cheers']),stale);
  assert.equal(ctx.actionTurn(order),undefined);
  const replayed=ctx.device().execute(command);
  assert.equal(replayed.events.length,3);
  assert.equal(replayed.events.filter(e=>e.type==='reply').length,1);
  assert.equal(replayed.card.type,'drink');
  assert.equal(replayed.game.level,2.5);
  const next=ctx.run({type:'serve',id:1}).card;
  assert.equal(ctx.actionTurn(next).settle('decline',['No thanks']).type,'refuse');
  assert.equal(ctx.read().game.level,2.5);
  assert.equal(ctx.read().game.pending,undefined);
  const cancelled=ctx.run({type:'serve',id:0}).card;
  const late=ctx.actionTurn(cancelled);
  const history=ctx.run({type:'end'}).history;
  assert.equal(history[0].events.find(e=>e.id===cancelled.id).status,'cancelled');
  ctx.run({type:'start'});
  assert.equal(late.current(),false);
  assert.throws(()=>late.settle('drink',['Cheers']),stale);
  assert.deepEqual(ctx.read().history,history);
  assert.equal(ctx.read().game.level,2.5);
});

test('Amber remembers a closed round, sobers offline and applies tone only while relevant',t=>{
  const ctx=account(t);
  const custom='  语速放慢…\n  Keep the room quiet.';
  ctx.run({type:'configure',scope:'role',patch:{tone1:custom}});
  ctx.run({type:'start'});
  const order=ctx.run({type:'serve',id:9}).card;
  ctx.actionTurn(order).settle('drink',['Cheers']);
  const closed=ctx.run({type:'end'}).history[0];
  ctx.tick(60*minute);
  const line=ctx.append({text:'还记得那杯吗？'});
  const before=ctx.ordinary(line,'a',ctx.device()).context;
  assert.equal(before.active,false);
  assert.equal(before.level,1.5);
  assert.equal(before.tone,custom);
  assert.equal(before.rules,undefined);
  assert.equal(before.recentEvents,undefined);
  assert.ok(closed.events.some(item=>item.drink?.name===defaultConfig.drink9.name));
  assert.equal(closed.events.at(-1).drinks,1);
  ctx.tick(90*minute);
  const after=ctx.ordinary(line).context;
  assert.equal(after.level,0);
  assert.equal(after.tone,undefined);
  assert.deepEqual(ctx.read().history[0],closed);
});

test('Amber can cancel an interrupted drink without ending the table or charging a later order',t=>{
  const ctx=account(t);
  const table=ctx.run({type:'start'}).active;
  const order=ctx.run({type:'serve',id:2}).card;
  const interrupted=ctx.actionTurn(order);
  ctx.append({text:'Wait a moment'});
  assert.equal(interrupted.current(),true);
  ctx.run({type:'configure',scope:'role',patch:{bar:'Changed during the request'}});
  assert.equal(interrupted.current(),false);
  assert.throws(()=>interrupted.settle('drink',['Cheers']),stale);
  assert.throws(()=>ctx.run({type:'cancel',eventId:randomUUID()}),stale);
  const cancellation=ctx.request({type:'cancel',eventId:order.id});
  const cancelled=ctx.device().execute(cancellation);
  assert.equal(cancelled.active.id,table.id);
  assert.equal(cancelled.game.pending,undefined);
  assert.equal(cancelled.events.find(e=>e.id===order.id).status,'cancelled');
  assert.equal(cancelled.game.level,0);
  const next=ctx.run({type:'serve',id:9}).card;
  const replay=ctx.service.execute(cancellation);
  assert.ok(replay.game.pending);
  assert.throws(()=>ctx.run(cancellation.action),stale);
  assert.equal(ctx.actionTurn(next).settle('drink',['Cheers']).level,2.5);
  assert.equal(ctx.read().active.id,table.id);
});

test('Independent tables remain empty under the previous ordinal reader, before and after closing',t=>{
  const ctx=account(t);
  ctx.append({text:'Existing private message'});
  const id=ctx.run({type:'start'}).active.id;
  ctx.append({text:'Later private message'});
  const legacyRead=()=>ctx.repo.db.prepare(`SELECT m.id FROM messages m JOIN amber_sessions s ON s.role=m.role_id
    WHERE s.id=? AND m.deleted=0 AND m.ordinal>=s.first_ordinal AND (s.last_ordinal IS NULL OR m.ordinal<=s.last_ordinal)`).all(id);
  assert.deepEqual(legacyRead(),[]);
  ctx.run({type:'end'});
  assert.deepEqual(legacyRead(),[]);
  const page=ctx.repo.pageHead();
  const versions=ctx.repo.db.prepare('SELECT total_changes() n').get().n;
  ctx.device();
  ctx.device();
  assert.equal(ctx.repo.db.prepare('SELECT total_changes() n').get().n,versions);
  assert.deepEqual(ctx.repo.pageHead(),page);
});

test('Pre-upgrade archives retain their original message boundaries, including same-clock sessions',t=>{
  const ctx=account(t);
  ctx.append({createdAt:ctx.now()+minute});
  const round1=ctx.run({type:'start'}).active.id;
  // Recreate the old ordinal ranges in a synthetic archive, including an empty session.
  const ordinal=()=>Number(ctx.repo.db.prepare("SELECT max(ordinal) AS n FROM messages WHERE role_id='a'").get().n);
  const legacy=(session,first,last)=>ctx.repo.db.prepare('UPDATE amber_sessions SET first_ordinal=?,last_ordinal=? WHERE id=?').run(first,last,session);
  const first=ordinal()+1;
  const inside=ctx.append({createdAt:ctx.now()-24*60*minute});
  ctx.append({text:'Other role'},'b');
  const reply=ctx.append({author:'char',text:'A reply'});
  ctx.run({type:'end'});
  legacy(round1,first,ordinal());
  ctx.append({createdAt:ctx.now()-minute});
  const round2=ctx.run({type:'start'}).active.id;
  ctx.run({type:'end'});
  legacy(round2,ordinal()+1,ordinal());
  const before=ctx.read();
  assert.notEqual(round1,round2);
  assert.deepEqual(before.history.map(s=>[s.id,s.messageIds]),[[round2,[]],[round1,[inside.id,reply.id]]]);
  ctx.run({type:'start'});
  const open=ctx.read().active.id;
  legacy(open,ordinal()+1,null);
  const newest=ctx.append({text:'Another round'});
  const oldOrder=ctx.run({type:'serve',id:9}).card;
  ctx.appendAction(oldOrder);
  const page=ctx.repo.pageHead();
  const upgraded=ctx.device();
  assert.deepEqual(ctx.repo.pageHead(),page);
  ctx.append({text:'Private message after the upgrade'});
  ctx.device();
  const current=upgraded.execute({role:'a',action:{type:'read'}});
  assert.deepEqual(current.history,before.history);
  assert.deepEqual(current.active.messageIds,[newest.id,oldOrder.id]);
  const pending=ctx.actionTurn(oldOrder,'a',upgraded);
  assert.deepEqual(pending.history,[]);
  assert.equal(pending.settle('drink',['Cheers']).level,2.5);
  assert.deepEqual(ctx.run({type:'end'}).history[0].messageIds,[newest.id,oldOrder.id]);
  assert.deepEqual(ctx.read('b').history,[]);
});

test('Amber preserves a hidden flight across sessions, rejects duplicate reveals and freezes previous results',t=>{
  const ctx=account(t);
  ctx.run({type:'start'});
  const started=ctx.now();
  const table=ctx.run({type:'flight'});
  assert.equal(table.game.flight.expires,started+70*minute);
  assert.equal(table.card.respond,false);
  assert.equal(table.game.flight.cups,undefined);
  const oldDevice=ctx.request({type:'reveal',index:1});
  const command=ctx.request({type:'reveal',index:2});
  const revealed=ctx.service.execute(command);
  // The second device receives the JSON card as persisted, omitting absent optional fields.
  assert.deepEqual(ctx.device().execute(command).card,JSON.parse(JSON.stringify(revealed.card)));
  assert.throws(()=>ctx.device().execute(oldDevice),stale);
  assert.equal(revealed.game.flight.left,4);
  assert.equal(revealed.card.picks.length,2);
  const reaction=ctx.actionTurn(revealed.card);
  assert.equal(reaction.event,'game');
  assert.equal(JSON.stringify(reaction.context).includes('"cups"'),false);
  assert.equal(reaction.settle('react',['Reaction']).settled,true);
  assert.throws(()=>reaction.settle('react',['Reaction']),stale);
  ctx.tick(20*minute);
  const archived=ctx.run({type:'end'}).history[0];
  ctx.tick(40*minute);
  ctx.run({type:'start'});
  const resumed=ctx.run({type:'flight'});
  assert.equal(resumed.game.flight.started,started);
  assert.equal(resumed.game.flight.left,4);
  const unused=()=>[0,1,2,3,4,5].find(i=>!ctx.read().game.flight.picks.some(p=>p.index===i));
  const next=ctx.run({type:'reveal',index:unused()});
  assert.equal(next.game.flight.left,2);
  assert.deepEqual(next.history[0],archived);
  assert.equal(next.events.some(e=>e.id===revealed.card.id),false);
  assert.equal(ctx.actionTurn(revealed.card),undefined);
  ctx.tick(10*minute);
  assert.throws(()=>ctx.run({type:'reveal',index:unused()}),{code:'amber_no_active_flight'});
  assert.equal(ctx.read().game.flight.expired,true);
  const fresh=ctx.run({type:'flight'});
  assert.equal(fresh.game.flight.left,6);
  assert.deepEqual(fresh.history[0],archived);
});

test('Amber private invitations need a stored matching reply, support both choices and suppress duplicate deliveries',t=>{
  const ctx=account(t);
  const first=ctx.append({text:'好久不见'});
  const a=ctx.ordinary(first),b=ctx.ordinary(first,'a',ctx.device());
  const card=a.invite();
  assert.equal(b.current(),false);
  assert.equal(b.invite(),undefined);
  assert.equal(ctx.read().invite,undefined);
  assert.throws(()=>ctx.run({type:'accept',inviteId:card.id}),stale);
  ctx.deliver(card);
  assert.equal(ctx.read().invite.id,card.id);
  assert.equal(ctx.ordinary(first).canInvite,false);
  assert.throws(()=>ctx.run({type:'accept',inviteId:card.id},'b'),stale);
  const declined=ctx.run({type:'decline',inviteId:card.id});
  assert.equal(declined.active,undefined);
  assert.equal(declined.invitations[0].status,'declined');
  assert.equal(b.current(),false);
  assert.equal(b.invite(),undefined);
  assert.throws(()=>ctx.run({type:'accept',inviteId:card.id}),stale);
  const next=ctx.ordinary(ctx.append({text:'周末有什么安排？'})).invite();
  ctx.deliver(next);
  const yes=ctx.request({type:'accept',inviteId:next.id});
  const no=ctx.request({type:'decline',inviteId:next.id});
  const started=ctx.service.execute(yes);
  assert.equal(started.invitations.at(-1).status,'accepted');
  assert.equal(started.active.id,ctx.device().execute(yes).active.id);
  assert.throws(()=>ctx.device().execute(no),stale);
  assert.equal(ctx.run({type:'start'}).active.id,started.active.id);
  assert.equal(ctx.read().events.length,1);
});

test('Amber does not allow an old proactive turn to invite after a whole round has elapsed',t=>{
  const ctx=account(t);
  const pending=ctx.device().snapshot('a',randomUUID(),'proactive');
  assert.equal(pending.canInvite,true);
  ctx.run({type:'start'});
  ctx.run({type:'end'});
  assert.equal(pending.current(),false);
  assert.equal(pending.invite(),undefined);
  assert.equal(ctx.read().invitations.length,0);
  assert.equal(ctx.service.snapshot('a',randomUUID(),'proactive').canInvite,true);
});

test('Amber invitation cards stop working when the source or the character reply is withdrawn',t=>{
  const ctx=account(t);
  for(const side of ['source','reply']){
    const sent=ctx.append({text:'Tonight?'});
    const card=ctx.ordinary(sent).invite();
    const reply=ctx.deliver(card);
    const pending=ctx.request({type:'accept',inviteId:card.id});
    ctx.revoke(side==='source'?sent.id:reply.id);
    assert.equal(ctx.read().invite,undefined);
    assert.equal(ctx.read().invitations.at(-1).status,'withdrawn');
    assert.throws(()=>ctx.device().execute(pending),stale);
    assert.equal(ctx.read().active,undefined);
  }
});

test('Amber proactive invite is bound to one role, message identity and the current role revision',t=>{
  const ctx=account(t);
  const proactive=()=>ctx.service.snapshot('a',randomUUID(),'proactive');
  const prior=proactive();
  ctx.repo.save('char','a',1,{permissions:{0:false}},randomUUID(),'revoke');
  ctx.repo.save('char','a',2,{permissions:{0:true}},randomUUID(),'regrant');
  assert.equal(prior.current(),false);
  assert.equal(prior.invite(),undefined);
  const lost=proactive().invite();
  assert.equal(proactive().canInvite,false);
  ctx.tick(2*minute);
  assert.equal(proactive().canInvite,true);
  const offered=proactive().invite();
  ctx.deliver(lost);
  assert.equal(ctx.read().invite,undefined);
  ctx.deliver(offered);
  assert.equal(ctx.read().invite.id,offered.id);
  assert.equal(proactive().canInvite,false);
  assert.equal(ctx.read('b').invite,undefined);
  const accepted=ctx.run({type:'accept',inviteId:offered.id});
  assert.ok(accepted.active);
  assert.equal(proactive().canInvite,false);
  assert.equal(ctx.read().invitations.length,2);
});

test('Amber recovery from a pre-game backup restores settings, rounds and receipts without moving the page head',async t=>{
  const root=await mkdtemp(join(tmpdir(),'snow-phone-amber-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const name='snow-phone-business.sqlite3',history=join(root,'history.sqlite3');
  const base=join(root,'base'),target=join(root,'target'),media=join(root,'media');
  const options={generation:randomUUID(),path:history};
  const clock=()=>1780000000000;
  const read={role:'a',action:{type:'read'}};
  const input=await snapshot.capture({
    readRaw:()=>JSON.stringify({user:{name:'Synthetic'},roles:[{id:'a',name:'Fixture'}]}),
    books:async()=>[],
  },'synthetic');
  const repo=new ProfileRepository(join(root,name),media,{...options,initialize:true});
  const commands=[];
  let page,final,expected;
  try{
    await importCandidate(repo,input,()=>{});
    await backupLibrary(repo,base);
    page=repo.pageHead();
    const initial=repo.watermark();
    const service=new AmberService(repo,clock);
    for(const action of [
      {type:'configure',scope:'default',patch:{bar:'Shared'}},
      {type:'configure',scope:'role',patch:{subtitle:'A night out'}},
      {type:'start'},{type:'flight'},{type:'reveal',index:1},
      {type:'say',turnId:randomUUID(),text:'Restored original line'},{type:'end'},
      {type:'start'},{type:'serve',id:2},
    ]){
      const command={role:'a',action,operationId:randomUUID(),version:service.execute(read).version};
      const {card}=service.execute(command);
      commands.push({command,cardId:card?.id});
      if(action.type==='say'){
        service.gameSnapshot('a',card.sessionId,card.id,card.turnId,card.text).settle('react',['Restored reply']);
      }
      assert.deepEqual(repo.pageHead(),page);
    }
    expected=service.execute(read);
    assert.equal(expected.history[0].events[2].type,'reveal');
    assert.equal(expected.history[0].events[4].text,'Restored reply');
    assert.deepEqual(expected.history[0].messageIds,[]);
    assert.equal(expected.game.flight.left,4);
    assert.equal(expected.game.pending.id,2);
    assert.equal(expected.config.bar,'Shared');
    assert.equal(expected.config.subtitle,'A night out');
    final=repo.watermark();
    assert.equal(final.sequence-initial.sequence,commands.length+1);
  }finally{repo.close();}
  assert.equal(await recoverGeneration(base,target,history,media,final),commands.length+1);
  assert.equal(await replayFrozen(target,history,media,final),0);
  const restored=new ProfileRepository(join(target,name),join(target,'media'),options);
  try{
    const service=new AmberService(restored,clock);
    assert.deepEqual(service.execute(read),expected);
    for(const {command,cardId} of commands)assert.equal(service.execute(command).card?.id,cardId);
    assert.deepEqual(service.execute(read),expected);
    assert.deepEqual(restored.pageHead(),page);
    assert.deepEqual(restored.watermark(),final);
  }finally{restored.close();}
});
