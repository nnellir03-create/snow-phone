import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {createServer} from 'node:net';
import {chromium} from 'playwright';
import {runInNewContext} from 'node:vm';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';

const origin='http://127.0.0.1:18765';
const bootstrap='synthetic_business_bootstrap_123456';
const prefix='/api/v1/business';
const sameOrigin={origin,host:new URL(origin).host};
const user={name:'合成用户',persona:'原始人设',extension:{newField:true}};
const role={id:'existing-id',name:'夜',nickname:'昵称',prompt:'原文',avatar:'data:image/png;base64,AAAA',
  voiceId:'voice-reference',chatDaily:{schedule:[{title:'喝茶'}]},chatInsights:{text:'原样保留'}};

function backup(data){
  const payload=JSON.stringify({source:origin,createdAt:'2026-12-14T00:00:00.000Z',
    raw:JSON.stringify(data),books:['array',0,[]]});
  return {format:'snow-phone-backup',version:1,payload,sha256:createHash('sha256').update(payload).digest('hex')};
}
function database(){
  const folder=mkdtempSync(join(tmpdir(),'snow-phone-e21-'));
  return {filename:join(folder,'snow-phone-business.sqlite3'),cleanup:()=>rmSync(folder,{recursive:true,force:true})};
}
async function harness(t,businessProfiles){
  const app=createCore({port:18765,bootstrap,repository:new ConfigRepository(':memory:'),businessProfiles,
    transport:()=>assert.fail('Unexpected model request')});
  t.after(()=>app.close());
  const session=await app.inject({method:'POST',url:'/api/v1/b2/session',
    headers:{...sameOrigin,authorization:'Bearer '+bootstrap}});
  assert.equal(session.statusCode,200);
  assert.match(session.headers['set-cookie'],businessProfiles?/Path=\/api\/v1;/u:/Path=\/api\/v1\/b2;/u);
  const headers={...sameOrigin,cookie:session.headers['set-cookie'].split(';')[0],'x-snow-csrf':session.json().csrf};
  return {app,headers,request:(method,path,payload,overrides)=>app.inject({
    method,url:prefix+path,payload,headers:{...headers,...overrides}
  })};
}

test('default core keeps the legacy profile source and does not register business routes',async t=>{
  const {request}=await harness(t);
  assert.equal((await request('GET','/profiles')).statusCode,404);
});

test('authenticated import preserves profiles and quarantines invalid records without merging similar roles',async t=>{
  const {filename,cleanup}=database();
  const {request}=await harness(t,new ProfileRepository(filename));
  t.after(cleanup);
  assert.deepEqual((await request('GET','/profiles')).json(),{source:'legacy',user:null,roles:[]});
  const archive=backup({user,roles:[role,{...role},{name:role.name},null,{id:17,name:'数字 ID'}],messages:[{id:'not-imported'}]});
  assert.equal((await request('GET','/profiles',undefined,{cookie:''})).statusCode,401);
  assert.equal((await request('POST','/import',archive,{'x-snow-csrf':'invalid'})).statusCode,403);
  assert.equal((await request('POST','/import',archive,{origin:'https://untrusted.invalid'})).statusCode,403);
  assert.equal((await request('POST','/import',{...archive,payload:archive.payload+' '})).statusCode,400);
  const imported=await request('POST','/import',archive);
  assert.equal(imported.statusCode,200,imported.body);
  assert.deepEqual(imported.json(),{summary:{digest:archive.sha256,users:1,roles:4,remapped:3,quarantined:1},replayed:false});
  assert.equal((await request('POST','/import',archive)).json().replayed,true);
  assert.equal((await request('POST','/import',backup({user:{name:'second origin'},roles:[]}))).statusCode,409);
  const result=(await request('GET','/profiles')).json();
  assert.equal(result.source,'sqlite');
  assert.deepEqual(result.user.profile,user);
  assert.deepEqual(result.roles[0].profile,role);
  assert.equal(new Set(result.roles.map(item=>item.id)).size,4);
  assert.ok(result.roles.slice(1).every(item=>item.id.startsWith('legacy-')));
  assert.deepEqual(result.roles.slice(1).map(item=>item.id),[1,2,4].map(ordinal=>{
    const key=JSON.stringify([archive.sha256,ordinal,0]);
    return 'legacy-'+createHash('sha256').update(key).digest('hex').slice(0,32);
  }));
  const db=new DatabaseSync(filename);
  try{
    assert.equal(db.prepare('SELECT legacy_id FROM legacy_map WHERE ordinal=4').get().legacy_id,'17');
    assert.equal(db.prepare('SELECT payload FROM import_issues').get().payload,'null');
    assert.equal(db.prepare("SELECT count(*) AS count FROM messages").get().count,0);
  }finally{db.close();}
});

test('revision conflicts and operation receipts survive concurrency, restart, and backup restore',async t=>{
  const {filename,cleanup}=database();
  const repo=new ProfileRepository(filename);
  const {request,app}=await harness(t,repo);
  t.after(cleanup);
  const edit={operationId:randomUUID(),expectedRevision:1,profile:{nickname:'更新'}};
  assert.equal((await request('PUT','/roles',{...edit,id:role.id})).statusCode,409);
  assert.equal((await request('POST','/import',backup({user,roles:[role]}))).statusCode,200);
  const results=await Promise.all([edit,{...edit,operationId:randomUUID()}].map(body=>request('PUT','/roles',{...body,id:role.id})));
  assert.deepEqual(results.map(response=>response.statusCode),[200,409]);
  assert.equal((await request('PUT','/roles',{...edit,id:role.id})).json().replayed,true);
  assert.equal((await request('PUT','/roles',{...edit,id:role.id,profile:{nickname:'different'}})).statusCode,409);
  assert.equal((await request('PUT','/roles',{...edit,id:role.id,profile:{id:'different'}})).statusCode,400);
  const create=await request('PUT','/roles',{id:'new-role',operationId:randomUUID(),expectedRevision:0,profile:{name:'新角色'}});
  assert.equal(create.json().profile.id,'new-role');
  assert.equal((await request('PUT','/user',{operationId:randomUUID(),expectedRevision:1,profile:{name:'更新用户'}})).json().profile.persona,user.persona);
  const restoredFile=join(filename,'../restored.sqlite3');
  repo.backupTo(restoredFile);
  await app.close();
  for(const file of [filename,restoredFile]){
    const reopened=new ProfileRepository(file);
    assert.equal(reopened.get('char',role.id).revision,2);
    assert.deepEqual(JSON.parse(reopened.get('char',role.id).payload),{...role,nickname:'更新'});
    reopened.close();
    const db=new DatabaseSync(file);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    assert.equal(db.prepare('PRAGMA user_version').get().user_version,7);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
    db.close();
  }
  const restored=await harness(t,new ProfileRepository(restoredFile));
  try{
    const replay=await restored.request('PUT','/roles',{...edit,id:role.id});
    assert.equal(replay.statusCode,200,replay.body);
    assert.equal(replay.json().replayed,true);
    assert.equal((await restored.request('GET','/profiles')).json().roles[0].revision,2);
  }finally{await restored.app.close();}
});

test('migration from v1 and failed import can be safely retried',async t=>{
  const {filename,cleanup}=database();
  new ProfileRepository(filename).close();
  const db=new DatabaseSync(filename);

  db.exec(`DROP TABLE playlist_entries; DROP TABLE worldbook_roles; DROP TABLE worldbook_entries; DROP TABLE order_lines; DROP TABLE wallet_ledger;
    DROP TABLE shared_playlists; DROP TABLE notes; DROP TABLE worldbooks; DROP TABLE orders; DROP TABLE wallets;
    ALTER TABLE imports DROP COLUMN apps_summary;
    DROP TABLE media_references; DROP TABLE library_archive; DROP TABLE reading_discussions;
      DROP TABLE reading_states; DROP TABLE book_versions; DROP TABLE books; DROP TABLE media_objects;
      ALTER TABLE imports DROP COLUMN library_summary;
      DROP TABLE forum_edges; DROP TABLE forum_posts; DROP TABLE forum_actors; DROP TABLE moment_comments; DROP TABLE moments;
    ALTER TABLE imports DROP COLUMN social_summary;
    DROP TABLE role_diaries; DROP TABLE role_schedules; DROP TABLE calendar_events;
    DROP TABLE desktop_notes; DROP TABLE app_records; ALTER TABLE imports DROP COLUMN life_summary;
    DROP TABLE memory_links; DROP TABLE call_turns; DROP TABLE call_sessions; DROP TABLE messages;
    ALTER TABLE imports DROP COLUMN conversation_summary;
    DROP TABLE operations; PRAGMA user_version=1;
    CREATE TRIGGER synthetic_interrupt BEFORE INSERT ON profiles WHEN NEW.kind='char'
    BEGIN SELECT RAISE(ABORT,'synthetic interruption'); END;`);
  const {request}=await harness(t,new ProfileRepository(filename));
  t.after(()=>db.close());
  t.after(cleanup);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version,7);
  const archive=backup({user,roles:[role]});
  assert.equal((await request('POST','/import',archive)).statusCode,500);
  assert.deepEqual((await request('GET','/profiles')).json(),{source:'legacy',user:null,roles:[]});
  assert.equal(db.prepare('SELECT count(*) AS rows FROM legacy_map').get().rows,0);
  db.exec('DROP TRIGGER synthetic_interrupt');
  assert.equal((await request('POST','/import',archive)).json().replayed,false);
});

test('Chromium imports, reads and saves roles with dot-segment IDs', {timeout:20000}, async t=>{
  const probe=createServer();
  await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));
  const port=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  const base='http://127.0.0.1:'+port;
  const app=createCore({port,bootstrap,repository:new ConfigRepository(':memory:'),
    businessProfiles:new ProfileRepository(':memory:'),transport:()=>assert.fail('Unexpected model request')});
  t.after(()=>{app.server.closeAllConnections();return app.close();});
  await app.listen({host:'127.0.0.1',port});
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.route(base+'/fixture',route=>route.fulfill({contentType:'text/html',body:'<script src="/ai/core-client.js"></script>'}));
  await page.goto(base+'/fixture');
  const archive=backup({user,roles:[{id:'.',name:'点'},{id:'..',name:'双点'}]});
  const result=await page.evaluate(async({archive,bootstrap,operations})=>{
    const client=globalThis.SnowPhoneModelClient;
    await client.connectCore(bootstrap);
    const sqlite=client.profileStore({source:'sqlite'});
    await sqlite.importBackup(archive);
    const before=(await sqlite.read()).roles.map(row=>row.id);
    for(const [index,id] of before.entries()){
      await sqlite.saveRole(id,{expectedRevision:1,operationId:operations[index],profile:{nickname:'已保存 '+id}});
    }
    return {before,after:(await sqlite.read()).roles.map(({id,revision,profile})=>[id,revision,profile.nickname])};
  },{archive,bootstrap,operations:[randomUUID(),randomUUID()]});
  assert.deepEqual(result,{before:['.','..'],after:[['.',2,'已保存 .'],['..',2,'已保存 ..']]});
});

test('browser adapter preserves legacy callbacks and uses the same authenticated client only in sqlite mode',async t=>{
  const {app,headers}=await harness(t,new ProfileRepository(':memory:'));
  const calls=[];
  const browser={location:new URL(origin),fetch:async(path,options)=>{
    calls.push(path);
    const response=await app.inject({url:path,method:options.method,payload:options.body,headers:{
      ...sameOrigin,cookie:headers.cookie,...options.headers
    }});
    return {ok:response.statusCode<400,status:response.statusCode,headers:{get:()=>null},json:async()=>response.json()};
  }};
  runInNewContext(readFileSync(new URL('../../ai/core-client.js',import.meta.url),'utf8'),browser);
  const legacy={read:()=>({source:'legacy',user,roles:[role]})};
  const client=browser.SnowPhoneModelClient;
  assert.equal(client.profileStore({legacy}),legacy);
  assert.deepEqual(calls,[]);
  const sqlite=client.profileStore({source:'sqlite'});
  await sqlite.importBackup(backup({user,roles:[role]}));
  assert.equal((await sqlite.read()).roles[0].profile.name,role.name);
  await sqlite.saveRole(role.id,{expectedRevision:1,operationId:randomUUID(),profile:{name:'更新'}});
  assert.deepEqual(calls,['/api/v1/b2/session',prefix+'/import',prefix+'/profiles',prefix+'/roles']);
});
