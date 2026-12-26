import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {selectPrivateTools} from '../dist/core/tool-selection.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {chatTasks} from '../dist/core/role-state.js';

const html=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
const observe=Function(html.slice(html.indexOf('const appChangeHistory='),html.indexOf('function stopChatJob('))+';return changedChatApps')();
const begin=html.indexOf('if(!await (delivery?saveState({delivery}):save()))');
const end=html.indexOf("void client.billResult?.(result.requestId,'saved')",begin);
const premature=html.slice(html.indexOf('const observed=!restricted'),begin).split('\n').find(line=>line.includes('observed.commit()'));
const finish=Function('observed','reference','appToolBinding','save',`return (async()=>{
  const delivery=null,previous=[],state={},oldInsights=undefined,char={},oldReaction=undefined,message={},job={},client={},result={};
  const accountMode=true,replies=[{}];
  ${html.slice(html.indexOf('const dailyChanges='),html.indexOf('const dailyZone='))}
  ${premature??''}
  ${html.slice(begin,end)}
  return dailyChange(char).sources.has(replies[0]);
})()`);

test('the account page consumes a change only after the matching reply commits',async()=>{
  const reference={},signal=new AbortController().signal;
  const check=reading=>observe(reference,new Map([['leave_reading_bubble',true]]),reading,signal);
  (await check('page 1')).commit();
  const next=await check('page 2');
  assert.deepEqual(next.changes,['reading']);
  await assert.rejects(finish(next,reference,reference,()=>false),/回复未落盘/);
  await finish(next,reference,{},()=>true);
  assert.deepEqual((await check('page 2')).changes,['reading']);
  assert.equal(await finish(next,reference,reference,()=>true),true);
  assert.deepEqual((await check('page 2')).changes,[]);
});

test('one change per granted app and turn, with no reading event without a position',()=>{
  const granted=[{name:'get_upcoming_events'},{name:'leave_reading_bubble'}];
  const input={current:{text:'Hi'},history:[]};
  const {changes}=selectPrivateTools(granted,input,{changedApps:['calendar','calendar','garden','reading']});
  assert.deepEqual(changes,['calendar']);
});

test('only the live read catalog can expose new app names and privacy refusals win',()=>{
  const granted=['get_character_schedule','read_character_diary','read_visible_moments'].map(name=>({name}));
  const input={current:{text:'Hi'},history:[]};
  const options={changedApps:['activity','activity','diary','moments','shopping','takeout','notes']};
  assert.deepEqual(selectPrivateTools(granted,input,options).changes,['activity','diary','moments']);
  options.changeGrants=[...granted,{name:'read_shopping_orders'},{name:'search_signed_notes'}];
  assert.deepEqual(selectPrivateTools(granted,input,options).changes,['activity','diary','moments','shopping']);
  input.current.text='不要查看任何应用';
  assert.deepEqual(selectPrivateTools(granted,input,options).changes,[]);
});

test('committed app changes survive restart and failed turns, with isolated grants and matching replies',t=>{
  const root=mkdtempSync(join(tmpdir(),'role-events-'));
  const open=initialize=>new ProfileRepository(join(root,'data.sqlite'),undefined,
    {generation:'synthetic',path:join(root,'events.sqlite'),initialize});
  let repo=open(true);
  t.after(()=>{repo.close();rmSync(root,{recursive:true,force:true});});
  let grants=repo.appGrants(true);
  repo.transaction(()=>repo.db.exec("INSERT INTO imports(digest,summary,conversation_summary,apps_summary,life_summary,social_summary) VALUES('mock','{}','{}','{}','{}','{}')"));
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:0,value:{behavior4:true}});
  for(const role of ['a','b']){
    repo.save('char',role,0,{name:role},randomUUID(),randomUUID());
    grants.allow(role,'calendar.read');
  }
  const tools=['get_upcoming_events','get_garden_status','read_character_diary','get_character_schedule'].map(name=>({name}));
  const changes=(role='a')=>chatTasks(repo,role,'synthetic','UTC',tools).changes;
  const user=(role,turnId)=>repo.conversations.saveMessages(role,randomUUID(),{action:'append',
    messages:[{id:turnId,profile:{role,author:'user',turnId,text:'你好'}}]});
  const reply=(role,turnId)=>repo.conversations.saveMessages(role,randomUUID(),{action:'append',source:{id:turnId,revision:1},
    messages:[{id:randomUUID(),profile:{role,author:'char',turnId,attemptId:randomUUID(),text:'你好'}}]});
  const save=(domain,id,payload)=>repo.life.fromPage(randomUUID(),[{role:'a',domain,id,expectedRevision:0,action:'save',payload}]);
  const day='2026-12-25';
  const event={title:'私密内容',date:day,time:'09:00'};
  save('calendar','old',event);
  assert.deepEqual(changes(),[]);
  user('a','first');reply('a','first');
  user('b','other');reply('b','other');
  save('calendar','new',event);
  save('calendar','another',event);
  save('diary','item',{day,text:'保留日记原文'});
  repo.social.saveRecord(randomUUID(),{domain:'couple',id:'a',role:'a',expectedRevision:0,
    value:{acceptedAt:1,garden:{active:{species:'lemon',health:70,care:1}}}});
  const head=repo.pageHead();
  assert.deepEqual(changes(),['calendar','diary','garden']);
  assert.deepEqual(changes('b'),[]);
  assert.deepEqual(repo.pageHead(),head);
  user('a','failed');
  repo.close();repo=open(false);grants=repo.appGrants(true);
  assert.deepEqual(changes(),['calendar','diary','garden']);
  grants.remove('a','calendar.read');
  save('calendar','revoked',event);
  grants.allow('a','calendar.read');
  assert.deepEqual(changes(),['diary','garden']);
  user('a','pending');
  reply('a','failed');
  assert.deepEqual(changes(),['diary','garden']);
  save('calendar','during',event);
  assert.deepEqual(changes(),['diary','garden'],'a second page cannot announce an in-flight change twice');
  reply('a','pending');
  assert.deepEqual(changes(),['calendar']);
  user('a','done');reply('a','done');
  assert.deepEqual(changes(),[]);
  const stamp=()=>chatTasks(repo,'a','done','UTC',tools).stamp();
  repo.close();repo=open(false);grants=repo.appGrants(true);
  const before=stamp();
  const page=repo.pageHead();
  grants.remove('b','calendar.read');
  grants.remove('a','notes.read');
  assert.equal(stamp(),before,'unrelated or missing grants must not affect this role');
  assert.throws(()=>repo.transaction(()=>{grants.remove('a','calendar.read');throw Error('abort');}),/abort/);
  assert.equal(stamp(),before,'a rolled back withdrawal is not a committed change');
  grants.remove('a','calendar.read');
  grants.allow('a','calendar.read');
  assert.deepEqual(repo.pageHead(),page,'grant metadata is independent of the business page version');
  assert.equal(repo.db.prepare("SELECT count(*) n FROM operations WHERE id LIKE 'role-grants:%'").get().n,0);
  repo.close();repo=open(false);grants=repo.appGrants(true);
  assert.notEqual(stamp(),before,'a revoke and re-grant must survive a service restart');
  const active=stamp();
  grants.remove();
  for(const scope of ['calendar.read','character.schedule.read','garden.read'])grants.allow('a',scope);
  repo.close();repo=open(false);grants=repo.appGrants(true);
  assert.notEqual(stamp(),active,'account-wide revocation must invalidate the previous grant version');
});

test('the event index selects only owned and explicitly shared records',async()=>{
  const {RoleChanges}=await import('../dist/business/role-changes.js');
  const changes=new RoleChanges();
  const observe=(id,entity,row,prior=null)=>changes.observe([{entity,prior:prior&&JSON.stringify(prior),after:JSON.stringify(row)}],id);
  const message=(author,attempt)=>['id','a','char',1,0,1,0,null,null,author,'turn',attempt,null,null,'{}'];
  observe(1,'messages',message('user',null));
  observe(2,'messages',message('char','reply'));
  const app=(value,domain)=>['id','a','char',0,1,0,JSON.stringify(value),domain];
  const grants=new Set(['shopping.order','takeout.order','music.control','book.annotate','notes.read','moments.publish','garden.read']);
  observe(3,'orders',app({roleId:'a',recipientId:'user'},'shopping'));
  observe(4,'orders',app({roleId:'b',payment:'proxy'},'takeout'));
  observe(5,'notes',app({authorRole:'b',source:'chat'}));
  observe(6,'reading_states',['book','v','b','char','{}']);
  observe(7,'app_records',['a','a','char',0,1,0,null,'{"acceptedAt":1,"invitation":{}}','couple']);
  assert.deepEqual(changes.read('a',grants),[]);
  observe(8,'orders',app({roleId:'a',recipientId:'char:a'},'shopping'));
  observe(9,'orders',app({roleId:'a',payment:'proxy'},'takeout'));
  observe(10,'notes',app({authorRole:'a',source:'chat'}));
  observe(11,'reading_states',['book','v','a','char','{}']);
  observe(12,'shared_playlists',['shared:a','a','char',0,1,0,'{}']);
  observe(13,'moments',['post','a','char',0,1,0,null,'{}']);
  assert.deepEqual(changes.read('a',grants),['shopping','takeout','notes','reading','music','moments']);
  assert.deepEqual(changes.read('a',new Set(['music.control'])),['music']);
  observe(14,'imports',['mock']);
  assert.deepEqual(changes.read('a',grants),[]);
});

test('recovery images with nested JSON values remain readable',async()=>{
  const {RoleChanges}=await import('../dist/business/role-changes.js');
  const changes=new RoleChanges();
  const message=(author,attempt)=>['id','a','char',1,0,1,0,null,null,author,'turn',attempt,null,null,{}];
  for(const [index,row] of [message('user',null),message('char','reply')].entries())
    changes.observe([{entity:'messages',prior:null,after:JSON.stringify(row)}],index+1);
  const couple=care=>JSON.stringify(['a','a','char',0,1,0,null,{acceptedAt:1,garden:{care}},'couple']);
  changes.observe([{entity:'app_records',prior:couple(0),after:couple(1)}],3);
  assert.deepEqual(changes.read('a',new Set(['garden.read'])),['garden']);
});
