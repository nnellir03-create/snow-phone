import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';

const bootstrap='synthetic_life_bootstrap_12345678';
const day='2035-06-04';
const hours=['00','05','08','11','14','17','20','23'];
const schedule={day,text:hours.map(hour=>hour+':00 活动 '+hour).join('\r\n'),createdAt:942,extension:{keep:true}};
const diary={id:'diary-old',day:'2035-06-03',text:'  原文\n🍵 ',createdAt:941,extension:{keep:true}};
const note={roleId:'r',author:'阿软',text:'  留言原文  ',createdAt:947,other:'原字段'};
const profile={id:'r',name:'阿软',chatDaily:{diaries:[diary,diary],schedule,extension:true},
  chatInsights:{thought:'旧想法',perspective:'原视角',wish:'原愿望',extension:true}};
const event={id:'event-r',role:'r',date:day,time:'23:59',title:'原日历',note:'备注',repeat:'monthly',source:{role:'r',id:'source-msg'},unknown:1};
const state={
  roles:[profile,{id:'s',name:'阿青',chatDaily:{diaries:[diary]}}],date:'2030-06-04',
  settings:{dailyGenAttempts:{['r|schedule|'+day]:{attempts:3,code:'原失败原因',at:948,extension:true}}},
  events:[event,{...event,id:'unowned',role:'',title:'共享'},{...event,id:'event-s',role:'s'},
    {...event,id:'orphan',role:'gone'}],
  desktopNotes:[note],desktopNotePlan:{day,roleId:'r',minute:1320,text:'自动计划',extension:'kept'},
  habitCheckins:{[day]:{'habit-water':5,'habit-meals':2,extension:true}},
  habitWakeups:{r:{updates:{[day]:{waterCups:5}},updatedAt:950,attempted:'original signature'}},
  messages:[{id:'source-msg',role:'r',author:'user',text:'日历关联正文',createdAt:950}]
};
function archive(value=state){
  const payload=JSON.stringify({source:'synthetic',createdAt:'2035-06-04T00:00:00.000Z',
    raw:JSON.stringify(value),books:['array',0,[]]});
  return {format:'snow-phone-backup',version:1,payload,sha256:createHash('sha256').update(payload).digest('hex')};
}
async function fixture(t,filename=':memory:',optIn=true){
  const origin='http://127.0.0.1:18765';
  let outbound=0;
  const repo=optIn?new ProfileRepository(filename):undefined;
  const app=createCore({port:18765,bootstrap,repository:new ConfigRepository(':memory:'),businessProfiles:repo,
    transport:()=>{outbound++;throw Error('Unexpected model request');}});
  t.after(()=>app.close());
  const common={origin,host:new URL(origin).host};
  const session=await app.inject({url:'/api/v1/b2/session',method:'POST',
    headers:{...common,authorization:'Bearer '+bootstrap}});
  assert.equal(session.statusCode,200);
  const headers={...common,cookie:session.headers['set-cookie'].split(';')[0],'x-snow-csrf':session.json().csrf};
  return {app,repo,usage:()=>outbound,request:(method,path,payload,override={})=>
    app.inject({url:'/api/v1/business'+path,method,payload,headers:{...headers,...override}})};
}
const entry=(domain,id,role,expectedRevision,payload,action='save')=>({domain,id,role,expectedRevision,payload,action});
const save=(changes,operationId=randomUUID(),habitReport)=>({operationId,changes,habitReport});

test('E2.3 imports all source fields and preserves E2.2 links, ordering, role scope and legacy defaults',async t=>{
  const legacy=await fixture(t,':memory:',false);
  assert.equal((await legacy.request('GET','/character-life?role=r')).statusCode,404);
  const {request,usage}=await fixture(t);
  assert.equal((await request('GET','/character-life?role=r')).statusCode,409);
  const backup=archive();
  assert.equal((await request('POST','/character-life-import',{...backup,sha256:'0'})).statusCode,400);
  assert.equal((await request('POST','/character-life-import',backup,{'x-snow-csrf':'wrong'})).statusCode,403);
  assert.equal((await request('POST','/conversation-import',backup)).statusCode,200);
  const response=await request('POST','/character-life-import',backup);
  assert.equal(response.statusCode,200,response.body);
  assert.equal(response.json().conversation.replayed,true);
  assert.deepEqual(response.json().life.summary,{counts:{diary:3,schedule:1,calendar:3,'desktop-note':1,
    'relationship-date':1,'habit-checkin':1,'habit-wakeup':1,'desktop-note-plan':1,'daily-attempt':1},quarantined:1});
  assert.equal((await request('POST','/character-life-import',backup)).json().life.replayed,true);
  assert.equal((await request('POST','/character-life-import',archive({...state,date:'2030-06-05'}))).statusCode,409);
  const result=(await request('GET','/character-life?role=r')).json();
  const rows=result.collections;
  assert.deepEqual(rows.diary.map(row=>row.payload),[diary,diary]);
  assert.notEqual(rows.diary[0].id,rows.diary[1].id);
  assert.deepEqual(rows.schedule[0].payload,schedule);
  assert.deepEqual(result.insights.payload,profile.chatInsights);
  assert.deepEqual(rows.calendar.map(item=>item.payload),state.events.slice(0,2));
  assert.equal(rows.calendar.some(item=>item.id==='anniversary'),false);
  assert.deepEqual(rows['relationship-date'][0].payload,{date:state.date});
  assert.deepEqual(rows['habit-checkin'][0].payload,state.habitCheckins[day]);
  assert.deepEqual(rows['habit-wakeup'][0].payload,state.habitWakeups.r);
  assert.deepEqual(rows['desktop-note'][0].payload,note);
  assert.deepEqual(rows['desktop-note-plan'][0].payload,state.desktopNotePlan);
  assert.deepEqual(rows['daily-attempt'][0].payload,state.settings.dailyGenAttempts['r|schedule|'+day]);
  assert.deepEqual((await request('GET','/message?role=r&id=source-msg')).json().profile,state.messages[0]);
  const other=(await request('GET','/character-life?role=s')).json().collections;
  assert.deepEqual(other.diary.map(item=>item.payload),[diary]);
  assert.deepEqual(other.calendar.map(item=>item.id),['unowned','event-s']);
  assert.deepEqual(other.schedule,[]);
  assert.deepEqual(other['habit-wakeup'],[]);
  assert.deepEqual(Object.keys((await request('GET','/character-life?role=r&view=activity')).json().collections),['schedule']);
  assert.equal(usage(),0);
});

test('E2.3 writes schedule and insights snapshots, clips notes and atomically saves habit reports',async t=>{
  const {request,usage}=await fixture(t);
  assert.equal((await request('POST','/character-life-import',archive())).statusCode,200);
  const next={...schedule,day:'2035-06-05',createdAt:951};
  const operation=save([entry('schedule','r','r',1,next),entry('insights','r','r',1,{thought:'新想法'})]);
  assert.equal((await request('PUT','/character-life',operation)).statusCode,200);
  assert.equal((await request('PUT','/character-life',operation)).json().replayed,true);
  assert.equal((await request('PUT','/character-life',save([entry('schedule','r','r',2,schedule)]))).statusCode,409);
  assert.equal((await request('PUT','/character-life',save([entry('schedule','r','r',2,{day:next.day,text:'错误格式'})]))).statusCode,400);
  assert.equal((await request('PUT','/character-life',save([entry('diary','another','r',0,diary)]))).statusCode,409);
  const insight=(await request('GET','/profiles')).json().roles[0].profile.chatInsights;
  assert.deepEqual(insight,{...profile.chatInsights,thought:'新想法'});
  const later=save([entry('calendar','event-r','r',1,{title:'更新日历'})]);
  const races=await Promise.all([later,save([entry('calendar','event-r','r',1,{title:'另一个更新'})])]
    .map(operation=>request('PUT','/character-life',operation)));
  assert.deepEqual(races.map(result=>result.statusCode).sort(),[200,409]);
  assert.equal((await request('PUT','/character-life',save([entry('calendar','event-r','r',2,undefined,'delete')]))).statusCode,200);
  const noteBatch=Array.from({length:31},(_,index)=>entry('desktop-note','new-'+index,'r',0,
    {text:'留言 '+index,createdAt:1000+index}));
  assert.equal((await request('PUT','/character-life',save(noteBatch))).statusCode,200);
  const before=(await request('GET','/character-life?role=r')).json().collections;
  assert.equal(before['desktop-note'].length,30);
  assert.equal(before['desktop-note'][0].payload.text,'留言 30');
  assert.equal(before['desktop-note'].at(-1).payload.text,'留言 1');
  assert.equal(before.schedule.length,1);
  assert.equal(before.schedule[0].payload.day,next.day);
  assert.equal(before.calendar.some(item=>item.id===event.id),false);
  const checkin=entry('habit-checkin',day,null,1,{'habit-water':6});
  const message={role:'r',id:'report',message:{author:'char',kind:'habitCheckin',text:'喝水汇报'},
    consumed:[{day,field:'waterCups',value:5}]};
  const invalid=save([checkin],randomUUID(),{...message,id:'source-msg'});
  assert.equal((await request('PUT','/character-life',invalid)).statusCode,409);
  const unchanged=(await request('GET','/character-life?role=r')).json().collections;
  assert.deepEqual(unchanged['habit-checkin'],before['habit-checkin']);
  assert.deepEqual(unchanged['habit-wakeup'],before['habit-wakeup']);
  const report=save([checkin],randomUUID(),message);
  assert.equal((await request('PUT','/character-life',report)).statusCode,200);
  assert.equal((await request('PUT','/character-life',report)).json().replayed,true);
  assert.equal((await request('GET','/message?role=r&id=report')).json().profile.text,'喝水汇报');
  assert.equal((await request('GET','/message?role=s&id=report')).statusCode,404);
  assert.equal(usage(),0);
  const duplicate=save([],randomUUID(),{...message,id:'another-report'});
  assert.equal((await request('PUT','/character-life',duplicate)).statusCode,409);
  assert.equal((await request('GET','/message?role=r&id=another-report')).statusCode,404);
});

test('E2.3 merges a late habit report against the current queue',async t=>{
  const {request}=await fixture(t);
  const seed={...state,habitWakeups:{r:{updates:{[day]:{waterCups:5,mealsLogged:1,steps:500}},attempted:'keep'}}};
  assert.equal((await request('POST','/character-life-import',archive(seed))).statusCode,200);
  const changed={[day]:{waterCups:6,mealsLogged:1,steps:500},'2035-06-05':{waterCups:2}};
  assert.equal((await request('PUT','/character-life',save([entry('habit-wakeup','r','r',1,{updates:changed})]))).statusCode,200);
  const late={role:'r',id:'late-report',message:{author:'char',kind:'habitCheckin',text:'已处理快照'},
    consumed:[{day,field:'waterCups',value:5},{day,field:'mealsLogged',value:1}]};
  assert.equal((await request('PUT','/character-life',save([],randomUUID(),late))).statusCode,200);
  const queue=(await request('GET','/character-life?role=r')).json().collections['habit-wakeup'][0];
  assert.equal(queue.revision,3);
  assert.deepEqual(queue.payload,{updates:{[day]:{waterCups:6,steps:500},'2035-06-05':{waterCups:2}},attempted:'keep'});
  assert.equal((await request('PUT','/character-life',save([],randomUUID(),{...late,id:'stale'}))).statusCode,409);
  assert.equal((await request('GET','/message?role=r&id=stale')).statusCode,404);
});

test('E2.3 diary restoration rejects an occupied day without changing tombstone or receipt',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'snow-phone-life-restore-'));
  const filename=join(folder,'business.sqlite3');
  const {request,app}=await fixture(t,filename);
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const seed={...state,roles:[{...profile,chatDaily:{diaries:[diary],schedule}}]};
  assert.equal((await request('POST','/character-life-import',archive(seed))).statusCode,200);
  assert.equal((await request('PUT','/character-life',save([entry('diary',diary.id,'r',1,undefined,'delete')]))).statusCode,200);
  assert.equal((await request('PUT','/character-life',save([entry('diary','replacement','r',0,diary)]))).statusCode,200);
  const restored=save([entry('diary',diary.id,'r',2,{text:'不可写入'})]);
  assert.equal((await request('PUT','/character-life',restored)).statusCode,409);
  const db=new DatabaseSync(filename);
  try{
    const row=db.prepare('SELECT revision,deleted,payload FROM role_diaries WHERE role_id=? AND id=?').get('r',diary.id);
    assert.deepEqual({...row},{revision:2,deleted:1,payload:JSON.stringify(diary)});
    assert.equal(db.prepare('SELECT 1 FROM operations WHERE id=?').get(restored.operationId),undefined);
  }finally{db.close();}
  assert.equal((await request('PUT','/character-life',save([entry('diary','replacement','r',1,undefined,'delete')]))).statusCode,200);
  assert.equal((await request('PUT','/character-life',restored)).statusCode,200);
  await app.close();
});

test('E2.3 rejects an empty habit report with a fresh operation key',async t=>{
  const {request}=await fixture(t);
  const seed={...state,habitWakeups:{r:{updates:{},attempted:'empty'}}};
  assert.equal((await request('POST','/character-life-import',archive(seed))).statusCode,200);
  const report={role:'r',id:'empty-report',message:{author:'char',kind:'habitCheckin',text:'不应保存'}};
  const invalid=save([entry('habit-wakeup','r','r',1,{updates:{}})],randomUUID(),report);
  assert.equal((await request('PUT','/character-life',invalid)).statusCode,400);
  assert.equal((await request('GET','/message?role=r&id=empty-report')).statusCode,404);
  assert.equal((await request('GET','/character-life?role=r')).json().collections['habit-wakeup'][0].revision,1);
});

test('E2.3 upgrades a populated v3 database and backfills only missing life data',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'snow-phone-e23-v3-'));
  const filename=join(folder,'snow-phone-business.sqlite3');
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const before=await fixture(t,filename);
  const backup=archive();
  try{
    assert.equal((await before.request('POST','/conversation-import',backup)).statusCode,200);
  }finally{await before.app.close();}
  const old=new DatabaseSync(filename);
  try{
    old.exec(`DROP TABLE playlist_entries; DROP TABLE worldbook_roles; DROP TABLE worldbook_entries; DROP TABLE order_lines; DROP TABLE wallet_ledger;
    DROP TABLE shared_playlists; DROP TABLE notes; DROP TABLE worldbooks; DROP TABLE orders; DROP TABLE wallets;
    ALTER TABLE imports DROP COLUMN apps_summary;
    DROP TABLE media_references; DROP TABLE library_archive; DROP TABLE reading_discussions;
      DROP TABLE reading_states; DROP TABLE book_versions; DROP TABLE books; DROP TABLE media_objects;
      ALTER TABLE imports DROP COLUMN library_summary;
      DROP TABLE forum_edges; DROP TABLE forum_posts; DROP TABLE forum_actors; DROP TABLE moment_comments; DROP TABLE moments;
      ALTER TABLE imports DROP COLUMN social_summary;
      DROP TABLE role_diaries; DROP TABLE role_schedules; DROP TABLE calendar_events;
      DROP TABLE desktop_notes; DROP TABLE app_records; ALTER TABLE imports DROP COLUMN life_summary;
      PRAGMA user_version=3;`);
  }finally{old.close();}
  const upgraded=await fixture(t,filename);
  try{
    assert.equal((await upgraded.request('GET','/character-life?role=r')).statusCode,409);
    const result=await upgraded.request('POST','/character-life-import',backup);
    assert.equal(result.statusCode,200,result.body);
    assert.equal(result.json().conversation.replayed,true);
    assert.equal(result.json().life.replayed,false);
    assert.equal((await upgraded.request('GET','/messages?role=r')).json().items.length,1);
    assert.equal((await upgraded.request('GET','/character-life?role=r')).json().collections.diary.length,2);
  }finally{await upgraded.app.close();}
});

test('E2.3 interrupted imports leave no partial state and recover across restart and backup',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'snow-phone-e23-'));
  const filename=join(folder,'snow-phone-business.sqlite3');
  const {request,repo,app}=await fixture(t,filename);
  const direct=new DatabaseSync(filename);
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  try{
    direct.exec(`CREATE TRIGGER stop_notes BEFORE INSERT ON desktop_notes
      BEGIN SELECT RAISE(ABORT,'interrupted'); END;`);
    const backup=archive();
    assert.equal((await request('POST','/character-life-import',backup)).statusCode,500);
    assert.equal((await request('GET','/profiles')).json().source,'legacy');
    assert.equal(direct.prepare('SELECT count(*) AS n FROM role_diaries').get().n,0);
    assert.equal(direct.prepare('SELECT count(*) AS n FROM messages').get().n,0);
    direct.exec('DROP TRIGGER stop_notes');
    assert.equal((await request('POST','/character-life-import',backup)).statusCode,200);
    assert.deepEqual(direct.prepare('PRAGMA foreign_key_check').all(),[]);
    assert.equal(direct.prepare('PRAGMA user_version').get().user_version,7);
    assert.equal(JSON.parse(direct.prepare("SELECT payload FROM import_issues WHERE kind='character_life'").get().payload).path,'events.3');
    const restored=join(folder,'recovered.sqlite3');
    repo.backupTo(restored);
    direct.close();
    await app.close();
    for(const path of [filename,restored]){
      const again=await fixture(t,path);
      try{
        assert.equal((await again.request('POST','/character-life-import',backup)).json().life.replayed,true);
        assert.deepEqual((await again.request('GET','/character-life?role=r')).json().collections.schedule[0].payload,schedule);
      }finally{await again.app.close();}
    }
  }finally{
    if(direct.isOpen)direct.close();
    await app.close();
  }
});
