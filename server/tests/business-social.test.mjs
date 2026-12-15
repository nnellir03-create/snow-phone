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
import {lifeMigration} from '../dist/business/life-schema.js';

const roles=[{id:'a',name:'阿夜'},{id:'b',name:'阿雾'}];
const moment={id:'public',text:'  原文\n🌳 ',photo:'data:image/png;base64,AAAA',visibility:'public',mentions:['a'],
  location:'路口',createdAt:9,liked:true,extension:{keep:1},
  comments:['旧评论',{author:'a',text:'无 ID 评论',replyTo:'legacy-0'},{id:'nested',author:'b',text:'第二层',replyTo:'legacy-0'}]};
const limited={id:'limited',author:'a',visibility:'partial',audience:['b'],text:'限定动态',comments:[]};
const privatePost={id:'private',author:'a',visibility:'private',text:'私密动态',comments:[]};
const forum={profile:{name:'合成用户',cover:'legacy-cover',unknown:true},following:['reader','snow-studio'],
  likes:{root:9,child:8},reposts:{root:7},people:{reader:{name:'读者',handle:'reader',unknown:2}},
  charActors:{'char:a':{profile:{name:'甲'},following:{reader:true},likes:{root:3},reposts:{root:3},votes:{root:1},operations:{old:'root'}}},
  posts:[{id:'root',author:'reader',text:'帖子',image:'legacy-photo',at:9,poll:{options:['甲','乙'],vote:0},custom:{flag:true}},
    {id:'child',author:'char:a',parent:'root',text:'回复',at:10},
    {author:'self',parent:'child',text:'无 ID 孙帖',at:11},
    {id:'demo',author:'snow-studio',demo:['示例','Demo'],at:1}],
  extension:{retained:true}};
const garden={active:{species:'lemon',health:83,care:3,careSlots:{water:1},careLog:[{task:'water',at:10}],
  note:{text:'评语',image:'legacy-image'}},journal:{rose:{count:2,user:'收获原文',harvest:{health:88}}},unknown:'保留'};
const keepsake={id:'msg',by:'both',text:'收藏快照',savedByUserAt:8,savedByCharAt:4,unknown:1};
const seed={roles,posts:[moment,limited,privatePost,{id:'unknown-author',author:'missing',text:'隔离'}],forum,date:'2030-06-04',
  messages:[{id:'msg',role:'a',author:'user',text:'实际消息',remembered:true}],
  togetherRoleId:'a',coupleDesktopRoleId:'a',couples:{a:{acceptedAt:7,garden,invitation:{day:'2035-06-04',kind:'walk'},
    keepsakes:{msg:keepsake,missing:{id:'missing',text:'来源缺失的快照',by:'char'}}},b:{acceptedAt:8,garden:{marker:'另一角色'}}},
  reelSaves:{'a|saved':true,'a|unsaved':false}};

function archive(data=seed){
  const payload=JSON.stringify({source:'synthetic',createdAt:'2035-06-04T00:00:00Z',
    raw:JSON.stringify(data),books:['array',0,[]]});
  return {format:'snow-phone-backup',version:1,payload,sha256:createHash('sha256').update(payload).digest('hex')};
}
async function fixture(t,filename=':memory:',enabled=true){
  const origin='http://127.0.0.1:18765',bootstrap='synthetic_social_bootstrap_123456';
  const repo=enabled?new ProfileRepository(filename):undefined;
  let outbound=0;
  const app=createCore({port:18765,bootstrap,businessProfiles:repo,repository:new ConfigRepository(':memory:'),
    transport:()=>{outbound++;throw Error('Unexpected model request');}});
  t.after(()=>app.close());
  const headers={origin,host:new URL(origin).host};
  const open=await app.inject({url:'/api/v1/b2/session',method:'POST',headers:{...headers,authorization:'Bearer '+bootstrap}});
  assert.equal(open.statusCode,200);
  headers.cookie=open.headers['set-cookie'].split(';')[0];
  headers['x-snow-csrf']=open.json().csrf;
  return {app,repo,usage:()=>outbound,request:(method,path,payload,override={})=>
    app.inject({method,url:'/api/v1/business'+path,payload,headers:{...headers,...override}})};
}
const put=(request,path,body,operationId=randomUUID())=>request('PUT',path,{operationId,...body});

test('E2.4 imports social originals, visibility, relationship and message references without side effects',async t=>{
  const {request,usage}=await fixture(t);
  const legacy=await fixture(t,':memory:',false);
  assert.equal((await legacy.request('GET','/social')).statusCode,404);
  const backup=archive();
  assert.equal((await request('POST','/social-import',{...backup,payload:backup.payload+' '})).statusCode,400);
  assert.equal((await request('POST','/social-import',backup,{'x-snow-csrf':'wrong'})).statusCode,403);
  assert.equal((await request('POST','/character-life-import',backup)).statusCode,200);
  const result=await request('POST','/social-import',backup);
  assert.equal(result.statusCode,200,result.body);
  assert.equal(result.json().life.replayed,true);
  assert.deepEqual(result.json().social.summary,{sourceMoments:4,moments:3,comments:3,actors:3,posts:4,edges:9,
    couples:2,keepsakes:2,reelSaves:2,issues:1});
  assert.equal((await request('POST','/social-import',backup)).json().social.replayed,true);
  assert.equal((await request('POST','/social-import',archive({...seed,date:'2030-06-05'}))).statusCode,409);
  const all=(await request('GET','/social')).json();
  assert.deepEqual(all.moments.map(row=>row.id),['public','limited','private']);
  const {comments,...original}=moment;
  const {comments:stored,...saved}=all.moments[0].payload;
  assert.deepEqual(saved,original);
  assert.equal(stored[0].text,comments[0]);
  assert.equal(stored[1].replyTo,stored[0].id);
  assert.equal(stored[2].replyTo,stored[0].id);
  assert.equal(new Set(stored.map(row=>row.id)).size,3);
  const a=(await request('GET','/social?role=a')).json();
  const b=(await request('GET','/social?role=b')).json();
  assert.deepEqual(b.moments.map(row=>row.id),['public','limited']);
  assert.deepEqual(b.couples.map(row=>row.id),['b']);
  assert.deepEqual(b.keepsakes,[]);
  assert.deepEqual(a.couples[0].payload.garden,garden);
  assert.deepEqual(a.keepsakes[0].payload,keepsake);
  assert.equal(a.keepsakes[0].sourceMessageId,'msg');
  assert.equal(a.keepsakes[1].sourceMessageId,null);
  assert.equal((await request('GET','/message?role=a&id=msg')).json().profile.remembered,true);
  const savedForum=all.forum.value;
  assert.deepEqual(savedForum.profile,forum.profile);
  assert.deepEqual(savedForum.people,forum.people);
  assert.deepEqual(savedForum.posts[0],forum.posts[0]);
  assert.equal(savedForum.posts[2].parent,'child');
  assert.deepEqual(savedForum.charActors,forum.charActors);
  assert.deepEqual(savedForum.extension,forum.extension);
  assert.deepEqual(all.reels.map(row=>row.payload.saved),[true,false]);
  assert.equal((await request('GET','/character-life')).json().collections['relationship-date'][0].payload.date,seed.date);
  assert.equal(usage(),0);
});

test('E2.4 enforces moment audience, revisions, nested reply and deletion behavior',async t=>{
  const {request}=await fixture(t);
  assert.equal((await request('POST','/social-import',archive())).statusCode,200);
  assert.equal((await put(request,'/social-moment',{action:'comment',role:'b',id:'private',expectedRevision:1,
    commentId:'forbidden',value:{text:'不能看见'}})).statusCode,403);
  assert.equal((await put(request,'/social-moment',{action:'save',id:'bad',expectedRevision:0,
    value:{visibility:'partial',audience:['missing'],text:'错误受众'}})).statusCode,400);
  assert.equal((await put(request,'/social-moment',{action:'comment',role:'a',id:'public',expectedRevision:1,
    commentId:'new',parentId:'nested',value:{text:'再回复'}})).statusCode,200);
  assert.equal((await put(request,'/social-moment',{action:'remove-comment',id:'public',commentId:'legacy-0',
    expectedRevision:2})).statusCode,200);
  const result=(await request('GET','/social?role=a')).json().moments[0];
  assert.equal(result.payload.comments.length,3);
  assert.equal(result.payload.comments.find(row=>row.id==='nested').replyTo,'legacy-0');
  const operationId=randomUUID();
  const toggle={action:'like',id:'public',expectedRevision:3,enabled:false};
  const saves=await Promise.all([put(request,'/social-moment',toggle,operationId),
    put(request,'/social-moment',{...toggle,enabled:true})]);
  assert.deepEqual(saves.map(row=>row.statusCode).sort(),[200,409]);
  assert.equal((await put(request,'/social-moment',toggle,operationId)).json().replayed,true);
  assert.equal((await put(request,'/social-moment',{action:'delete',id:'public',expectedRevision:4})).statusCode,200);
  assert.equal((await request('GET','/social')).json().moments.some(item=>item.id==='public'),false);
});

test('E2.4 forum snapshot writes clean descendants, preserve scoped relations and guard share rollback',async t=>{
  const {request}=await fixture(t);
  assert.equal((await request('POST','/social-import',archive())).statusCode,200);
  const current=(await request('GET','/social')).json().forum;
  const value=structuredClone(current.value);
  value.posts=value.posts.filter(row=>row.id!=='root');
  value.posts.unshift({id:'new',author:'self',text:'新动态',image:'legacy-photo',at:12});
  value.following.push('window-seat');
  const body={expectedRevision:current.revision,value,share:{role:'a',id:'msg',
    message:{forumPostId:'new',author:'user',text:'不应保存'}}};
  const conflict=await put(request,'/social-forum',body);
  assert.equal(conflict.statusCode,409,conflict.body);
  assert.deepEqual((await request('GET','/social')).json().forum,current);
  body.share.id='share-msg';
  body.share.message.text='分享动态';
  const success=await put(request,'/social-forum',body);
  assert.equal(success.statusCode,200,success.body);
  const stored=(await request('GET','/social')).json().forum;
  assert.deepEqual(stored.value.posts.map(row=>row.id),['new','demo']);
  assert.deepEqual(stored.value.likes,{});
  assert.deepEqual(stored.value.reposts,{});
  assert.equal(stored.value.charActors['char:a'].likes.root,3);
  assert.equal(stored.value.following.at(-1),'window-seat');
  assert.equal((await request('GET','/message?role=a&id=share-msg')).json().profile.forumPostId,'new');
  assert.equal((await request('GET','/message?role=b&id=share-msg')).statusCode,404);
});

test('E2.4 saves existing garden transition snapshots and collections without recreating history',async t=>{
  const {request,usage}=await fixture(t);
  assert.equal((await request('POST','/social-import',archive())).statusCode,200);
  const next={domain:'couple',role:'a',id:'a',expectedRevision:1,value:{garden:{
    ...garden,active:{...garden.active,care:4,careSlots:{water:2}}
  }}};
  assert.equal((await put(request,'/social-interaction',next)).statusCode,200);
  const harvested={...garden,journal:{...garden.journal,lemon:{count:1,harvest:{health:83,care:100}}}};
  delete harvested.active;
  assert.equal((await put(request,'/social-interaction',{...next,expectedRevision:2,value:{garden:harvested}})).statusCode,200);
  const replanted={...harvested,active:{species:'rose',health:100,care:0,slot:0}};
  assert.equal((await put(request,'/social-interaction',{...next,expectedRevision:3,value:{garden:replanted}})).statusCode,200);
  const keep={domain:'keepsake',role:'a',id:'msg',expectedRevision:1,value:{by:'char',note:'更新收藏备注'}};
  assert.equal((await put(request,'/social-interaction',keep)).statusCode,200);
  assert.equal((await put(request,'/social-interaction',{...keep,role:'b',expectedRevision:0})).statusCode,404);
  const stored=(await request('GET','/social?role=a')).json();
  assert.deepEqual(stored.couples[0].payload.garden,replanted);
  assert.deepEqual(stored.couples[0].payload.invitation,seed.couples.a.invitation);
  assert.deepEqual(stored.keepsakes[0].payload,{...keepsake,by:'char',note:'更新收藏备注'});
  assert.equal(stored.keepsakes[0].sourceMessageId,'msg');
  assert.equal(usage(),0);
});

test('E2.4 a granted like changes only the dispatched post edge',async t=>{
  const {request,repo}=await fixture(t);
  assert.equal((await request('POST','/social-import',archive())).statusCode,200);
  const before=(await request('GET','/social')).json().forum;
  const value=structuredClone(before.value);
  const operationId=randomUUID(),turnId=randomUUID();
  const args={action:'like',enabled:true,postId:'child'};
  const account=value.charActors['char:a'];
  account.likes.child=100;
  account.likes.demo=100;
  account.operations[turnId+'|'+JSON.stringify(args)]='';
  assert.throws(()=>repo.social.saveForum(operationId,{expectedRevision:before.revision,value},
    {role:'a',turnId,args}),/app_tool_permission_denied/);
  assert.deepEqual((await request('GET','/social')).json().forum,before);
  delete account.likes.demo;
  value.posts.reverse();
  assert.throws(()=>repo.social.saveForum(operationId,{expectedRevision:before.revision,value},
    {role:'a',turnId,args}),/app_tool_permission_denied/);
  assert.deepEqual((await request('GET','/social')).json().forum,before);
  value.posts.reverse();
  assert.equal(repo.social.saveForum(operationId,{expectedRevision:before.revision,value},{role:'a',turnId,args}).replayed,false);
});

test('E2.4 preserves ambiguous raw forum references across read and unrelated save',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'snow-phone-e24-ambiguous-'));
  const filename=join(folder,'business.sqlite3');
  const {request}=await fixture(t,filename);
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const legacy={posts:[{id:'same',text:'第一条'},{id:'same',text:'第二条'},
    {id:'child',parent:'same',repostOf:'same',text:'歧义引用'}],likes:{same:19}};
  assert.equal((await request('POST','/social-import',archive({...seed,forum:legacy}))).statusCode,200);
  const {forum}= (await request('GET','/social')).json();
  const child=forum.value.posts.find(post=>post.id==='child');
  assert.equal(child.parent,undefined);
  assert.equal(child.repostOf,undefined);
  assert.deepEqual(forum.value.likes,{});
  forum.value.extension={newValue:true};
  assert.equal((await put(request,'/social-forum',{expectedRevision:forum.revision,value:forum.value})).statusCode,200);
  const db=new DatabaseSync(filename);
  try{
    const row=db.prepare("SELECT parent_id,repost_id,payload FROM forum_posts WHERE id='child'").get();
    assert.equal(row.parent_id,null);
    assert.equal(row.repost_id,null);
    assert.equal(JSON.parse(row.payload).parent,'same');
    assert.equal(JSON.parse(row.payload).repostOf,'same');
    const edge=db.prepare("SELECT target_ref,target_post_id,ambiguous,payload FROM forum_edges WHERE kind='likes'").get();
    assert.deepEqual({...edge},{target_ref:'same',target_post_id:null,ambiguous:1,payload:'19'});
  }finally{db.close();}
});

test('E2.4 upgrades v4 with existing lifestyle rows and backfills the same source',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'snow-phone-e24-v4-'));
  const filename=join(folder,'business.sqlite3');
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const first=await fixture(t,filename);
  const backup=archive();
  try{assert.equal((await first.request('POST','/character-life-import',backup)).statusCode,200);}
  finally{await first.app.close();}
  const old=new DatabaseSync(filename);
  try{
    const originalAppRecords=lifeMigration.slice(lifeMigration.indexOf('CREATE TABLE app_records'));
    old.exec(`DROP TABLE playlist_entries; DROP TABLE worldbook_roles; DROP TABLE worldbook_entries; DROP TABLE order_lines; DROP TABLE wallet_ledger;
    DROP TABLE shared_playlists; DROP TABLE notes; DROP TABLE worldbooks; DROP TABLE orders; DROP TABLE wallets;
    ALTER TABLE imports DROP COLUMN apps_summary;
    DROP TABLE media_references; DROP TABLE library_archive; DROP TABLE reading_discussions;
      DROP TABLE reading_states; DROP TABLE book_versions; DROP TABLE books; DROP TABLE media_objects;
      ALTER TABLE imports DROP COLUMN library_summary;
      DROP TABLE forum_edges; DROP TABLE forum_posts; DROP TABLE forum_actors;
      DROP TABLE moment_comments; DROP TABLE moments; ALTER TABLE imports DROP COLUMN social_summary;
      ALTER TABLE app_records RENAME TO fixture_v5_app_records; DROP INDEX life_app_role;
      ${originalAppRecords}
      INSERT INTO app_records(id,role_id,role_kind,ordinal,revision,deleted,legacy_id,payload,domain)
        SELECT id,role_id,role_kind,ordinal,revision,deleted,legacy_id,payload,domain FROM fixture_v5_app_records;
      DROP TABLE fixture_v5_app_records; PRAGMA user_version=4;`);
  }finally{old.close();}
  const upgraded=await fixture(t,filename);
  try{
    assert.equal((await upgraded.request('GET','/social')).statusCode,409);
    assert.equal((await upgraded.request('GET','/character-life')).json().collections['relationship-date'][0].payload.date,seed.date);
    const imported=await upgraded.request('POST','/social-import',backup);
    assert.equal(imported.statusCode,200,imported.body);
    assert.equal(imported.json().life.replayed,true);
    assert.equal(imported.json().conversation.replayed,true);
    assert.equal(imported.json().social.replayed,false);
  }finally{await upgraded.app.close();}
});

test('E2.4 interrupted same-source import rolls back and recovers across restart and SQLite backup',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'snow-phone-e24-'));
  const filename=join(folder,'business.sqlite3');
  const initial=await fixture(t,filename);
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const backup=archive();
  const db=new DatabaseSync(filename);
  try{
    db.exec(`CREATE TRIGGER stop_social BEFORE INSERT ON forum_posts
      BEGIN SELECT RAISE(ABORT,'synthetic interruption'); END;`);
    assert.equal((await initial.request('POST','/social-import',backup)).statusCode,500);
    assert.equal((await initial.request('GET','/profiles')).json().source,'legacy');
    assert.equal(db.prepare('SELECT count(*) AS n FROM moments').get().n,0);
    db.exec('DROP TRIGGER stop_social');
    assert.equal((await initial.request('POST','/social-import',backup)).statusCode,200);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version,7);
    const restored=join(folder,'restored.sqlite3');
    initial.repo.backupTo(restored);
    db.close();
    await initial.app.close();
    for(const file of [filename,restored]){
      const reopened=await fixture(t,file);
      try{
        assert.equal((await reopened.request('POST','/social-import',backup)).json().social.replayed,true);
        assert.equal((await reopened.request('GET','/social?role=a')).json().keepsakes[0].sourceMessageId,'msg');
      }finally{await reopened.app.close();}
    }
  }finally{
    if(db.isOpen)db.close();
    await initial.app.close();
  }
});
