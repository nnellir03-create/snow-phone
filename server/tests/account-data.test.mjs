import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,mkdirSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {archiveKey,seal,unseal} from '../dist/core/archive-format.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {clearInteractions} from '../dist/core/clear-interactions.js';
import {AccountHosts} from '../dist/core/account-gateway.js';
import {encodeRecord,decodeRecord} from '../dist/business/library-import.js';

test('a sealed archive restores binary objects and rejects incomplete or changed files before decoding',async t=>{
  const root=mkdtempSync(join(tmpdir(),'snow-data-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const key=await archiveKey(root);
  const file=join(root,'payload'),save=join(root,'save.snow');
  const source=Buffer.concat([Buffer.from('synthetic-multilingual-资料'),Buffer.alloc(131073,71)]);
  writeFileSync(file,source);
  const vault='memory/'+'a'.repeat(64)+'/vault/合成/entry.md';
  await seal(key,new Map([['business.db',file],[vault,file]]),save);
  const bytes=readFileSync(save);
  assert.equal(bytes.includes('synthetic-multilingual'),false);
  const output=join(root,'restore');
  mkdirSync(output);
  await unseal(await archiveKey(root),save,output);
  assert.deepEqual(readFileSync(join(output,vault)),source);
  assert.deepEqual(readFileSync(join(output,'business.db')),source);
  bytes[55]^=1;
  for(const [i,data] of [bytes,bytes.subarray(0,-21),Buffer.from('{}')].entries()){
    const dir=join(root,'invalid'+i);
    mkdirSync(dir);writeFileSync(save,data);
    await assert.rejects(unseal(key,save,dir));
    assert.equal(existsSync(join(dir,'business.db')),false);
  }
});

test('one account waits for replacement while independent accounts remain available',async()=>{
  const hosts=new AccountHosts(async id=>({id,core:{close:async()=>{}}}));
  await hosts.use('a',async()=>assert.equal(await hosts.exclusive('a',async()=>assert.fail()),false));
  const stop=Promise.withResolvers();
  const job=hosts.exclusive('a',()=>stop.promise);
  let hit=false;
  const read=hosts.use('a',()=>{hit=true;});
  assert.equal(await hosts.use('b',host=>host.id),'b');
  assert.equal(hit,false);
  stop.resolve();
  assert.equal(await job,true);
  await read;
  assert.equal(hit,true);
  await hosts.close();
});

test('clear one character without rewriting personas, peer comments, book progress or shared note text',t=>{
  const repo=new ProfileRepository(':memory:');
  t.after(()=>repo.close());
  repo.appGrants(true);
  repo.enableAmber();
  const db=repo.enableMemory();
  for(const id of ['a','b']){
    db.prepare("INSERT INTO profiles VALUES('char',?,0,1,?)").run(id,JSON.stringify({id,name:'同名',bs:'原文',chatInsights:'past'}));
    db.prepare("INSERT INTO messages(id,role_id,ordinal,revision,payload) VALUES(?,?,0,1,'{}')").run(id,id);
    db.prepare("INSERT INTO memory_runtime_registry(role_id,space) VALUES(?,?)").run(id,id);
    db.prepare("INSERT INTO role_app_grants VALUES(?,'notes.read')").run(id);
    db.prepare("INSERT INTO forum_actors(id,kind,role_id,ordinal,payload) VALUES(?,'char',?,0,'{}')").run('char:'+id,id);
    db.prepare("INSERT INTO library_archive(id,ordinal,kind,role_id,payload) VALUES(?,0,'model-output',NULL,?)").run(id,encodeRecord({roleId:id,output:id}));
  }
  db.exec(`INSERT INTO moments(id,ordinal,revision,payload) VALUES('p',0,1,'{"text":"unchanged","audience":["a","b"]}');
    INSERT INTO moment_comments(moment_id,id,role_id,ordinal,payload) VALUES('p','c1','a',0,'{"text":"removed"}');
    INSERT INTO moment_comments(moment_id,id,parent_id,role_id,ordinal,payload) VALUES('p','c2','c1','b',1,'{"text":"preserved","replyTo":"c1"}');
    INSERT INTO forum_posts(id,author_ref,actor_id,ordinal,payload) VALUES('f1','char:a','char:a',0,'{}');
    INSERT INTO forum_posts(id,author_ref,actor_id,parent_id,ordinal,payload) VALUES('f2','char:b','char:b','f1',1,'{"text":"peer","parent":"f1"}');
    INSERT INTO role_diaries(id,role_id,ordinal,revision,payload) VALUES('d','a',0,1,'{}');
    INSERT INTO calendar_events(id,role_id,ordinal,revision,payload) VALUES('e','b',0,1,'{}');
    INSERT INTO books(id,revision,ordinal,payload) VALUES('book',1,0,'{}');
    INSERT INTO media_objects VALUES('media',printf('%064d',0),'text/plain',2);
    INSERT INTO book_versions VALUES('book','v','media',1);`);
  db.prepare("INSERT INTO reading_states(book_id,version_id,char_id,payload) VALUES('book','v','a',?)").run(encodeRecord({charId:'a',progress:0.6}));
  for(const id of ['a','b'])db.prepare("INSERT INTO reading_discussions VALUES('book',?,?)").run(id==='a'?1:2,encodeRecord({charId:id}));
  db.prepare("INSERT INTO notes(id,ordinal,payload) VALUES('shared',0,?)").run(JSON.stringify({body:'mine\nAAA\nBBB',
    signedAppends:[{authorRole:'a',start:5,end:8},{authorRole:'b',start:9,end:12}]}));
  assert.throws(()=>clearInteractions(db,'missing',new Set()));
  const shared=db.prepare('INSERT INTO moments(id,ordinal,revision,payload) VALUES(?,?,1,?)');
  shared.run('partial',1,JSON.stringify({visibility:'partial',audience:['a'],mentions:['a'],text:'mine'}));
  shared.run('public',2,JSON.stringify({visibility:'public',mentions:['a','b'],text:'shared'}));
  clearInteractions(db,'a',new Set());
  const moment=id=>JSON.parse(db.prepare('SELECT payload FROM moments WHERE id=?').get(id).payload);
  assert.deepEqual(moment('partial'),{visibility:'private',audience:[],mentions:[],text:'mine'});
  assert.deepEqual(moment('public'),{visibility:'public',mentions:['b'],text:'shared'});
  const one=table=>db.prepare('SELECT * FROM '+table).get();
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.equal(one('messages').role_id,'b');
  assert.equal(one('calendar_events').role_id,'b');
  assert.equal(one('role_diaries'),undefined);
  assert.equal(one('memory_runtime_registry').role_id,'b');
  assert.equal(one('library_archive').id,'b');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM role_app_grants').get().n,2);
  assert.deepEqual(JSON.parse(repo.get('char','a').payload),{id:'a',name:'同名',bs:'原文'});
  assert.equal(JSON.parse(repo.get('char','b').payload).chatInsights,'past');
  assert.deepEqual(JSON.parse(one('moments').payload),{text:'unchanged',audience:['b']});
  assert.deepEqual(JSON.parse(one('moment_comments').payload),{text:'preserved'});
  assert.equal(one('moment_comments').parent_id,null);
  assert.equal(one('forum_posts').parent_id,null);
  assert.deepEqual(JSON.parse(one('forum_posts').payload),{text:'peer'});
  assert.deepEqual(JSON.parse(one('notes').payload),{body:'mine\nBBB',signedAppends:[{authorRole:'b',start:5,end:8}]});
  assert.deepEqual(decodeRecord(one('reading_states').payload),{charId:'',progress:0.6});
  assert.equal(decodeRecord(one('reading_discussions').payload).charId,'b');
});
