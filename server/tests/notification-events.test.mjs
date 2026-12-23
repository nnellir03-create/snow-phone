import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempDisposableSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {notificationChanges,notificationCalendar} from '../dist/core/notification-events.js';

const now=Date.parse('2026-12-23T08:00:00Z');
function fixture(t){
  const tmp=mkdtempDisposableSync(join(tmpdir(),'snow-notifications-'));
  const repo=new ProfileRepository(join(tmp.path,'main.sqlite'),undefined,
    {path:join(tmp.path,'changes.sqlite'),generation:randomUUID(),initialize:true});
  t.after(()=>{repo.close();tmp.remove();});
  const {db}=repo;
  repo.transaction(()=>db.prepare("INSERT INTO imports(digest,summary,conversation_summary,life_summary,social_summary,apps_summary) VALUES('mock','{}','{}','{}','{}','{}')").run());
  for(const id of ['a','b'])repo.save('char',id,0,{name:id},randomUUID(),randomUUID());
  const head=()=>repo.watermark().sequence;
  const cursor=head();
  const changes=(from=cursor,through=head())=>notificationChanges(db,from,through,now);
  const save=command=>repo.conversations.saveMessages('a',randomUUID(),command);
  const message=(profile={})=>{
    const id=randomUUID();
    save({action:'append',messages:[{id,profile:{id,role:'a',author:'char',createdAt:now,text:'你好',...profile}}]});
    return {id,revision:1};
  };
  const life=(domain,id,role,payload,expectedRevision=0)=>repo.life.mutate(randomUUID(),[{
    domain,id,role,payload,expectedRevision,action:payload?'save':'delete'
  }]);
  const event=(id,date,time,repeat='never',role=null)=>life('calendar',id,role,{date,time,repeat,title:id});
  const calendar=(zone,from,until)=>notificationCalendar(db,zone,Date.parse(from),Date.parse(until));
  return {repo,db,head,cursor,changes,message,save,life,event,calendar};
}

test('fresh characters only, page boundaries and current message state are enforced',t=>{
  const f=fixture(t);
  f.message({author:'user'});
  f.message({createdAt:now-900000});
  f.message({createdAt:now+60001});
  f.message({revoked:true});
  f.message({kind:'voiceCall',callStatus:'answered'});
  f.message({kind:'voiceCall',callStatus:'missed',voiceCall:true});
  const first=f.head();
  f.message({text:'第一条'});
  const boundary=f.head();
  f.message({kind:'proactive',text:'主动'});
  f.message({kind:'proactive',voiceCall:true,text:'主动来电'});
  f.message({voiceCall:true,text:'来电'});
  const toDelete=f.message(),toEdit=f.message(),toRevoke=f.message();
  f.save({action:'delete',target:toDelete});
  f.save({action:'patch',target:toEdit,patch:{text:'改后'}});
  f.save({action:'patch',target:toRevoke,patch:{revoked:true}});
  assert.deepEqual(f.changes(f.cursor,first),[]);
  assert.deepEqual(f.changes(first,boundary).map(e=>e.preview),['第一条']);
  assert.deepEqual(f.changes(boundary).map(e=>[e.type,e.preview]),[['proactive','主动'],['call','主动来电'],['call','来电']]);
  const events=f.changes();
  assert.ok(events.every(e=>e.at===now&&e.role==='a'&&e.key.startsWith(e.type+':')));
  assert.equal(new Set(events.map(e=>e.key)).size,4);
  assert.deepEqual(f.changes(),events);
  assert.deepEqual(f.changes(f.head()),[]);
});

test('normal chat bubbles share a key and later media saves do not notify again',t=>{
  const f=fixture(t);
  const turnId=randomUUID(),attemptId=randomUUID(),source=f.message({author:'user',turnId});
  const ids=[randomUUID(),randomUUID()];
  f.save({action:'append',source,messages:ids.map((id,i)=>({id,profile:{
    id,author:'char',text:i?'第二条':'首行\n内容',createdAt:now+i,turnId,attemptId
  }}))});
  const cursor=f.head();
  f.save({action:'patch',target:{id:ids[0],revision:1},patch:{charMedia:{kind:'image',status:'ready'}}});
  assert.deepEqual(f.changes(cursor),[]);
  assert.deepEqual(f.changes().map(e=>[e.type,e.preview]),[['chat','首行 内容']]);
});

test('one invitation per multi-bubble reply, with no notices from an extended replacement',t=>{
  const f=fixture(t);
  const turnId=randomUUID(),source=f.message({author:'user',turnId});
  const batch=(ids,attemptId)=>ids.map((id,i)=>({id,profile:{id,author:'char',text:'消息'+i,turnId,attemptId,
    createdAt:now+i,...(i===0&&{voiceCall:true})}}));
  const ids=[randomUUID(),randomUUID()];
  f.save({action:'append',source,messages:batch(ids,randomUUID())});
  assert.deepEqual(f.changes().map(e=>[e.type,e.preview]),[['call','消息0']]);
  const cursor=f.head();
  f.save({action:'regenerate',source,replaces:ids.map(id=>({id,revision:1})),
    messages:batch([...ids,randomUUID()],randomUUID())});
  assert.deepEqual(f.changes(cursor),[]);
  assert.deepEqual(f.changes(),[]);
});

test('an import and previously imported messages cannot produce notifications',t=>{
  const f=fixture(t);
  f.repo.transaction(()=>{
    f.db.prepare("UPDATE imports SET summary='{}'").run();
    f.message();
  });
  const row=f.message();
  f.repo.transaction(()=>f.db.prepare('UPDATE messages SET source_ordinal=2 WHERE id=?').run(row.id));
  assert.deepEqual(f.changes(),[]);
});

test('new role posts and comments notify, user posts, likes and removals stay silent',t=>{
  const f=fixture(t);
  const moment=command=>f.repo.social.saveMoment(randomUUID(),command);
  const id=randomUUID();
  moment({action:'save',id,expectedRevision:0,value:{createdAt:now,text:'用户动态'}});
  moment({action:'like',id,expectedRevision:1,enabled:true});
  moment({action:'comment',id,commentId:randomUUID(),expectedRevision:2,value:{text:'我的评论'}});
  moment({action:'comment',id,commentId:randomUUID(),role:'a',expectedRevision:3,value:{text:'角色回复',createdAt:now}});
  moment({action:'comment',id,commentId:randomUUID(),role:'b',expectedRevision:4,value:{text:'旧格式'}});
  moment({action:'save',id:randomUUID(),role:'b',expectedRevision:0,value:{author:'b',text:'角色动态',createdAt:now}});
  assert.deepEqual(f.changes().map(e=>[e.type,e.role,e.preview]),
    [['moments','a','角色回复'],['moments','b','旧格式'],['moments','b','角色动态']]);
  moment({action:'delete',id,expectedRevision:5});
  assert.deepEqual(f.changes().map(e=>e.preview),['角色动态']);
});

test('a diary backfill uses the actual save time and edits do not notify again',t=>{
  const f=fixture(t),day='2026-08-01';
  const payload={day,text:'补写内容',createdAt:now};
  f.life('diary','entry','a',payload);
  const [event]=f.changes();
  assert.equal(event.type,'diary');
  assert.equal(event.role,'a');
  assert.equal(event.at,now);
  assert.equal(event.preview,payload.text);
  const cursor=f.head();
  f.life('diary','entry','a',{text:'重写'},1);
  assert.deepEqual(f.changes(cursor),[]);
  assert.deepEqual(f.changes(),[]);
});

test('calendar uses local wall time, an open lower bound and 09:00 for all-day entries',t=>{
  const f=fixture(t);
  f.event('at','2026-12-23','08:59','never','a');
  f.event('day','2026-12-23','');
  f.event('tomorrow','2026-12-24','08:59');
  f.event('removed','2026-12-23','08:59');
  f.life('calendar','removed',null,undefined,1);
  const zone='Asia/Kathmandu';
  const list=f.calendar(zone,'2026-12-23T03:13:59Z','2026-12-23T03:15Z');
  assert.deepEqual(list.map(e=>[e.preview,e.role,e.at]),[
    ['at','a',Date.parse('2026-12-23T03:14Z')],['day',undefined,Date.parse('2026-12-23T03:15Z')]
  ]);
  assert.deepEqual(f.calendar(zone,'2026-12-23T03:14Z','2026-12-23T03:15Z'),list.slice(1));
  assert.deepEqual(f.calendar('invalid-zone','2026-12-23T03:14Z','2026-12-23T03:15Z'),[]);
});

test('calendar repeats skip short months, non-leap years and dates before the original',t=>{
  const f=fixture(t);
  f.event('monthly','2026-01-31','07:00','monthly');
  f.event('yearly','2024-02-29','07:00','yearly');
  f.event('future','2029-02-28','07:00','monthly');
  f.event('once','2025-02-28','07:00');
  assert.deepEqual(f.calendar('UTC','2026-02-01','2026-03-01'),[]);
  const month=f.calendar('UTC','2026-01-31','2026-04-01');
  assert.deepEqual(month.map(e=>e.preview),['monthly','monthly']);
  assert.notEqual(month[0].key,month[1].key);
  assert.deepEqual(f.calendar('UTC','2028-02-29','2028-03-01').map(e=>e.preview),['yearly']);
});

test('calendar handles missing and repeated daylight-saving minutes',t=>{
  const f=fixture(t);
  f.event('gap','2026-03-08','02:15');
  f.event('fold','2026-11-01','01:15');
  const zone='America/New_York';
  assert.deepEqual(f.calendar(zone,'2026-03-08','2026-03-09'),[]);
  const first=f.calendar(zone,'2026-11-01T05:14Z','2026-11-01T05:15Z');
  assert.deepEqual(first.map(e=>e.preview),['fold']);
  assert.deepEqual(f.calendar(zone,'2026-11-01T06:14Z','2026-11-01T06:15Z'),[]);
});

test('only confirmed relationship anniversaries are included in the calendar',t=>{
  const f=fixture(t);
  f.repo.transaction(()=>{
    const insert=f.db.prepare("INSERT INTO app_records(id,role_id,domain,ordinal,revision,payload) VALUES(?,?,'couple',0,1,?)");
    for(const role of ['a','b'])insert.run(role,role,JSON.stringify({anniversary:'2024-12-23',acceptedAt:role==='a'?1:0}));
  });
  f.event('anniversary','2026-12-23','09:00');
  const events=f.calendar('Asia/Shanghai','2026-12-23T00:59Z','2026-12-23T01:00Z');
  assert.deepEqual(events.map(e=>[e.type,e.role,e.preview]),[['calendar','a','纪念日']]);
});
