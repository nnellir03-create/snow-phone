import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {copyFile,mkdir,mkdtemp,rm,unlink,writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {chromium} from 'playwright';
import snapshot from '../../storage/snapshot.js';
import {createCore} from '../dist/core/app.js';
import {notificationWorker} from '../dist/core/notification-worker.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {backupLibrary,restoreLibraryBackup,verifyLibraryBackup} from '../dist/business/library-backup.js';

const original=' 前文\r\n📚日语\r尾\uD800 ';
const sha=value=>createHash('sha256').update(value).digest('hex');
const png=Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de','hex');
const wav=Buffer.from('524946460c000000574156456461746100000000','hex');
const cover='data:image/png;base64,'+png.toString('base64');
const voice={mime:'audio/wav',base64:wav.toString('base64'),metadata:'原始声音属性'};
const book={id:'book',title:'合成书',format:'epub',text:original,chapters:[{title:'第一章',offset:0},{title:'第二章',offset:7}],
  anchor:1,progress:0.1,charId:'a',cover,extension:undefined};
const progress={id:'progress:book',readingState:{anchor:7,progress:0.8,finished:true,charId:'a',
  discussion:[{charId:'a',anchor:7,question:'原文问题',answer:'原文回答',at:20,operation:'char-bubble:fixture'}],
  extension:{retain:true}}};
const archiveId='model-output:voice:2035-06-04:sample';
const raw={user:{avatar:cover},roles:[{id:'a',avatar:cover,references:[cover]}],
  messages:[{id:'pic',role:'a',author:'user',photo:cover},{id:'audio',role:'a',author:'char',generatedVoice:voice},
    {id:'missing',role:'a',author:'user',photo:'blob:expired'}],
  posts:[{id:'moment',photo:cover,visibility:'public'}],forum:{profile:{cover},posts:[{id:'forum',author:'self',image:cover}]},
  bookNotes:{[JSON.stringify(['a','书名','作者'])]:[{kind:'片段',text:'保留批注'}]},
  couples:{a:{acceptedAt:1,garden:{journal:{rose:{image:cover}}}}}};
const books=[{...book,chapters:[...book.chapters,{title:'无效章节',offset:9999}]},progress,{id:'progress:orphan',readingState:{anchor:0}}];
async function backup(state=raw,records=books,includeArchive=true){
  const output={id:archiveId,recordType:'model-output',feature:'voice',day:'2035-06-04',
    createdAt:'2035-06-04T01:00:00Z',kind:'audio',output:voice};
  return snapshot.capture({readRaw:()=>JSON.stringify(state),books:async()=>[
    ...records,...(includeArchive?[output]:[])
  ]},'synthetic');
}
const bootstrap='synthetic_library_bootstrap_123456';
async function fixture(t,options={}){
  const root=options.root??await mkdtemp(join(tmpdir(),'snow-phone-e25-'));
  const db=options.db??join(root,'snow-phone-business.sqlite3');
  const port=options.port??18765;
  const origin='http://127.0.0.1:'+port;
  const repo=options.legacy?undefined:new ProfileRepository(db,join(root,'media'));
  const app=createCore({port,bootstrap,repository:new ConfigRepository(':memory:'),businessProfiles:repo,
    transport:()=>assert.fail('Unexpected model request')});
  t.after(async()=>{await app.close();if(!options.root)await rm(root,{recursive:true,force:true});});
  if(options.worker)app.get('/api/v1/business/test-worker.js',(_req,reply)=>
    reply.header('Service-Worker-Allowed','/').type('application/javascript').send(notificationWorker));
  const headers={origin,host:new URL(origin).host};
  const open=await app.inject({method:'POST',url:'/api/v1/b2/session',headers:{...headers,authorization:'Bearer '+bootstrap}});
  assert.equal(open.statusCode,200);
  headers.cookie=open.headers['set-cookie'].split(';')[0];
  headers['x-snow-csrf']=open.json().csrf;
  const api=(method,path,payload,override={})=>app.inject({method,url:'/api/v1/business'+path,payload,headers:{...headers,...override}});
  return {root,db,origin,repo,app,api,port};
}
const ref=value=>value.slice('snow-phone-media:'.length);
const upload=(api,bytes,mime,kind='media',digest=sha(bytes))=>
  api('PUT','/media-upload?'+new URLSearchParams({kind,mime,sha256:digest,bytes:bytes.length}),bytes,
    {'content-type':'application/octet-stream'});

test('E2.5 imports IDB originals, UTF-16 anchors and media across all four business batches',async t=>{
  const {api,db}=await fixture(t);
  const legacy=await fixture(t,{legacy:true});
  assert.equal((await legacy.api('GET','/books')).statusCode,404);
  const archive=await backup();
  assert.equal((await api('POST','/library-import',{...archive,sha256:'0'})).statusCode,400);
  const pre=await api('POST','/import',archive);
  assert.equal(pre.statusCode,200,pre.body);
  const stale=(await api('GET','/profiles')).json().user.revision;
  const imported=await api('POST','/library-import',archive);
  assert.equal(imported.statusCode,200,imported.body);
  assert.deepEqual(imported.json().library.summary,{books:1,progress:1,discussions:1,archives:1,annotations:1,issues:2,
    mediaReferences:11,unavailableMedia:1,mediaObjects:3});
  assert.equal((await api('POST','/library-import',archive)).json().library.replayed,true);
  const shelf=(await api('GET','/books?limit=1')).json();
  assert.equal(shelf[0].book.text,undefined);
  const details=(await api('GET','/book?id=book')).json();
  assert.deepEqual(details.book.chapters,book.chapters);
  assert.equal(details.progress.anchor,7);
  assert.equal(details.progress.finished,true);
  assert.deepEqual(details.discussion,progress.readingState.discussion);
  const body=await api('GET','/book-body?id=book&version='+details.version);
  assert.equal(body.statusCode,200,body.body);
  assert.deepEqual(body.rawPayload,Buffer.from(original,'utf16le'));
  assert.match(body.headers['cache-control'],/no-store/);
  assert.equal(details.version,sha(Buffer.from(original,'utf16le')));
  const profiles=(await api('GET','/profiles')).json();
  assert.equal(profiles.user.revision,stale+1);
  assert.equal(profiles.roles[0].revision,2);
  assert.equal((await api('GET','/social')).json().forum.revision,2);
  assert.equal((await api('PUT','/user',{expectedRevision:stale,operationId:randomUUID(),profile:{avatar:cover}})).statusCode,409);
  const oldAvatar=ref(profiles.user.profile.avatar);
  const image=(await api('GET','/message?role=a&id=pic')).json().profile.photo;
  assert.notEqual(oldAvatar,ref(image));
  assert.deepEqual((await api('GET','/media?id='+ref(image))).rawPayload,png);
  const cached=await api('GET','/media?id='+ref(image),undefined,{'if-none-match':'"old", W/"'+sha(png)+'"'});
  assert.equal(cached.statusCode,304);
  assert.equal(cached.rawPayload.length,0);
  assert.equal(cached.headers['cache-control'],'private, no-store');
  assert.equal((await api('GET','/media?id='+ref(image))).headers['cache-control'],'private, no-store');
  assert.equal(cached.headers.vary,'Cookie, X-SP-Account');
  assert.equal(cached.headers['x-sp-media-key'],undefined);
  const secure=await api('GET','/media?id='+ref(image),undefined,{'x-sp-cache':'1','x-sp-account':'synthetic'});
  assert.equal(secure.headers['cache-control'],'private, no-store');
  assert.equal(Buffer.from(secure.headers['x-sp-media-key'],'base64').length,32);
  const validated=await api('GET','/media?id='+ref(image),undefined,{'x-sp-cache':'1','x-sp-account':'synthetic','if-none-match':secure.headers.etag});
  assert.equal(validated.statusCode,304);
  assert.equal(validated.headers['x-sp-media-key'],secure.headers['x-sp-media-key']);
  assert.equal((await api('GET','/media?id='+ref(image),undefined,{cookie:'','if-none-match':'*'})).statusCode,401);
  assert.equal((await api('GET','/media?id='+oldAvatar,undefined,{cookie:''})).statusCode,401);
  assert.equal((await api('GET','/media?id=..%2F..%2Fsecret')).statusCode,400);
  const audio=(await api('GET','/message?role=a&id=audio')).json().profile.generatedVoice;
  assert.equal(audio.metadata,voice.metadata);
  const partial=await api('GET','/media?id='+ref(audio.base64),undefined,{range:'bytes=2-6'});
  assert.match(partial.headers['cache-control'],/no-store/);
  const replaced=await api('GET','/media?id='+ref(audio.base64),undefined,{range:'bytes=2-6','if-range':'"old"'});
  assert.equal(replaced.statusCode,200);
  assert.deepEqual(replaced.rawPayload,wav);
  assert.equal(partial.statusCode,206);
  assert.deepEqual(partial.rawPayload,wav.subarray(2,7));
  assert.equal((await api('GET','/media?id='+ref(audio.base64),undefined,{range:'bytes=999-'})).statusCode,416);
  const archived=(await api('GET','/library-archive')).json()[0].record;
  assert.equal(archived.id,archiveId);
  const notes=(await api('GET','/reading-annotations?role=a')).json();
  assert.deepEqual(notes[0].notes,[{kind:'片段',text:'保留批注'}]);
  assert.deepEqual((await api('GET','/reading-annotations?role=b')).json(),[]);
  assert.equal(archived.output.metadata,voice.metadata);
  assert.deepEqual((await api('GET','/media?id='+ref(archived.output.base64))).rawPayload,wav);
  const unavailable=(await api('GET','/media-references?kind=message&id=missing&sub=')).json()[0];
  assert.equal(unavailable.state,'unavailable');
  assert.equal((await api('GET','/media?id='+unavailable.id)).statusCode,410);
  const direct=new DatabaseSync(db);
  try{
    assert.equal(direct.prepare("SELECT reason FROM media_references WHERE owner_id='missing'").get().reason,'temporary_reference');
    assert.equal(direct.prepare("SELECT count(*) AS count FROM media_references WHERE owner_kind='forum-post'").get().count,1);
    assert.equal(direct.prepare("SELECT count(*) AS count FROM media_references WHERE owner_kind='social-record'").get().count,1);
    assert.match(direct.prepare("SELECT payload FROM import_issues WHERE code='orphan_reading_state'").get().payload,/progress:orphan/);
    assert.deepEqual(direct.prepare('PRAGMA foreign_key_check').all(),[]);
  }finally{direct.close();}
});

test('E2.5 validates revision, replaces avatars independently, keeps legacy inline progress and cleans deleted books',async t=>{
  const {api,repo,root}=await fixture(t);
  assert.equal((await api('POST','/library-import',await backup(raw,[book],false))).statusCode,200);
  const contents=(await api('GET','/book?id=book')).json();
  assert.equal(contents.progress.anchor,1);
  const invalid={id:'book',expectedRevision:1,version:contents.version,position:{anchor:1000},operationId:randomUUID()};
  assert.equal((await api('PUT','/reading',invalid)).statusCode,400);
  assert.equal((await api('PUT','/reading',{...invalid,version:'a'.repeat(64)})).statusCode,409);
  const write={...invalid,position:{anchor:7,finished:true},discussion:[{anchor:7,charId:'a',answer:'回覆'}]};
  assert.equal((await api('PUT','/reading',write)).statusCode,200);
  assert.equal((await api('PUT','/reading',write)).json().replayed,true);
  assert.equal((await api('PUT','/reading',{...write,operationId:randomUUID()})).statusCode,409);
  const updated=Buffer.concat([png,Buffer.from([1])]);
  assert.equal((await upload(api,updated,'image/jpeg')).statusCode,400);
  assert.equal((await upload(api,updated,'image/png','media','f'.repeat(64))).statusCode,400);
  const file=await upload(api,updated,'image/png');
  assert.equal(file.statusCode,200,file.body);
  const avatar={owner:{kind:'profile',id:'user',sub:'user'},field:['avatar'],expectedRevision:1,
    objectId:file.json().id,operationId:randomUUID()};
  const saved=await api('PUT','/media-reference',avatar);
  assert.equal(saved.statusCode,200);
  assert.equal((await api('PUT','/media-reference',avatar)).json().replayed,true);
  assert.equal((await api('PUT','/media-reference',{...avatar,operationId:randomUUID(),expectedRevision:2})).statusCode,200);
  const backupDir=join(root,'versions'),restored=join(root,'versions-restored');
  await backupLibrary(repo,backupDir);
  await restoreLibraryBackup(backupDir,restored);
  const history=new DatabaseSync(join(restored,'snow-phone-business.sqlite3'),{readOnly:true});
  try{
    const previous=history.prepare('SELECT o.sha256 FROM media_references r JOIN json_each(r.prior_objects) h JOIN media_objects o ON o.id=h.value WHERE r.id=?').all(saved.json().result.id);
    assert.deepEqual(previous.map(row=>row.sha256),[sha(png)]);
  }finally{history.close();}
  const profiles=(await api('GET','/profiles')).json();
  assert.deepEqual((await api('GET','/media?id='+ref(profiles.user.profile.avatar))).rawPayload,updated);
  assert.deepEqual((await api('GET','/media?id='+ref(profiles.user.profile.avatar),undefined,{'if-none-match':'"'+sha(png)+'"'})).rawPayload,updated);
  const message=(await api('GET','/message?role=a&id=pic')).json();
  assert.deepEqual((await api('GET','/media?id='+ref(message.profile.photo))).rawPayload,png);
  assert.equal((await api('DELETE','/book',{id:'book',expectedRevision:2,operationId:randomUUID()})).statusCode,200);
  assert.equal((await api('GET','/book?id=book')).statusCode,404);
  assert.equal((await api('GET','/media?id='+ref(contents.book.cover))).statusCode,404);
  assert.equal((await api('GET','/media?id='+ref(contents.book.cover),undefined,{'if-none-match':'*'})).statusCode,404);
  assert.equal((await api('GET','/media?id='+ref(message.profile.photo))).statusCode,200);
  assert.equal((await repo.library.inventory()).unfinished.length,0);
});

test('E2.5 retains failed publications for recovery and validates independent backup generations',async t=>{
  const {api,repo,db,root}=await fixture(t);
  const payload=await backup();
  const staging=join(root,'media','staging');
  await mkdir(join(root,'media'),{recursive:true});
  await writeFile(staging,'Synthetic file obstructing staging');
  assert.equal((await api('POST','/library-import',payload)).statusCode,500);
  assert.equal((await api('GET','/profiles')).json().source,'legacy');
  await unlink(staging);
  const direct=new DatabaseSync(db);
  try{
    direct.exec("CREATE TRIGGER fail_book BEFORE INSERT ON books BEGIN SELECT RAISE(ABORT,'synthetic failure'); END;");
    assert.equal((await api('POST','/library-import',payload)).statusCode,500);
    assert.equal(direct.prepare('SELECT count(*) AS n FROM media_references').get().n,0);
    assert.equal((await repo.library.inventory()).unlinked.length,3);
    direct.exec('DROP TRIGGER fail_book');
    assert.equal((await api('POST','/library-import',payload)).statusCode,200);
  }finally{direct.close();}
  const path=join(root,'backup'),restore=join(root,'restored');
  const manifest=await backupLibrary(repo,path);
  assert.equal(manifest.version,7);
  assert.equal(manifest.files.length,3);
  await restoreLibraryBackup(path,restore);
  const restored=await fixture(t,{root:restore,db:join(restore,'snow-phone-business.sqlite3')});
  const book=(await restored.api('GET','/book?id=book')).json();
  assert.equal(book.progress.anchor,7);
  assert.deepEqual((await restored.api('GET','/media?id='+ref(book.book.cover))).rawPayload,png);
  const current=(await api('GET','/book?id=book')).json();
  await api('PUT','/reading',{id:'book',expectedRevision:1,version:current.version,operationId:randomUUID(),position:{anchor:5}});
  const newer=join(root,'newer');
  await backupLibrary(repo,newer);
  await copyFile(join(newer,'manifest.json'),join(path,'manifest.json'));
  await assert.rejects(verifyLibraryBackup(path),/generation or digest/);
  await unlink(join(restore,'media','objects',sha(png)));
  assert.equal((await restored.api('GET','/media?id='+ref(book.book.cover))).statusCode,410);
  await assert.rejects(verifyLibraryBackup(restore));
  await restored.app.close();
});

test('Chromium revalidates private images and voice after navigation without downloading them twice',async t=>{
  const reservation=createServer();
  await new Promise(resolve=>reservation.listen(0,'127.0.0.1',resolve));
  const {port}=reservation.address();
  await new Promise(resolve=>reservation.close(resolve));
  const {app,origin,api}=await fixture(t,{port,worker:true});
  const archive=await backup();
  for(const path of ['/import','/library-import'])assert.equal((await api('POST',path,archive)).statusCode,200);
  const image=(await api('GET','/message?role=a&id=pic')).json().profile.photo;
  const audio=(await api('GET','/message?role=a&id=audio')).json().profile.generatedVoice.base64;
  const urls=[image,audio].map(value=>'/api/v1/business/media?id='+ref(value));
  const transfers=[];
  app.server.on('request',(req,res)=>{
    if(urls.includes(req.url))res.on('finish',()=>transfers.push(res.statusCode));
  });
  await app.listen({host:'127.0.0.1',port});
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  const session=await page.request.post(origin+'/api/v1/b2/session',{headers:{origin,authorization:'Bearer '+bootstrap}});
  assert.equal(session.status(),200);
  await page.goto(origin+'/ai/core-client.js');
  await page.evaluate(async()=>{
    await globalThis.caches.open('snow.cache.v1.synthetic.image');
    await globalThis.caches.open('snow.cache.v1.synthetic.audio');
    await navigator.serviceWorker.register('/api/v1/business/test-worker.js',{scope:'/'});
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  const read=()=>page.evaluate(paths=>Promise.all(paths.map(async path=>{
    const response=await fetch(path,{headers:{'X-SP-Account':'synthetic'}});
    return response.ok?Array.from(new Uint8Array(await response.arrayBuffer())):response.status;
  })),urls);
  assert.deepEqual(await read(),[[...png],[...wav]]);
  await page.reload();
  assert.deepEqual(await read(),[[...png],[...wav]]);
  assert.deepEqual(transfers,[200,200,304,304]);
  for(const path of ['/frontend/garden/pool.webp','/snow-phone-icon-192.png']){
    const asset=await app.inject({url:path,headers:{host:new URL(origin).host}});
    assert.equal(asset.statusCode,200);
    assert.equal(asset.headers['cache-control'],'private, no-store');
  }
  await page.context().clearCookies();
  assert.deepEqual(await read(),[401,401]);
});

test('E2.5 Chromium adapter uploads and lazily reads a large book without changing source text', {timeout:30000},async t=>{
  const reservation=createServer();
  await new Promise(resolve=>reservation.listen(0,'127.0.0.1',resolve));
  const {port}=reservation.address();
  await new Promise(resolve=>reservation.close(resolve));
  const {app,origin}=await fixture(t,{port});
  await app.listen({host:'127.0.0.1',port});
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.route(origin+'/storage/*',route=>route.fulfill({contentType:'text/javascript',
    path:fileURLToPath(new URL('../..'+new URL(route.request().url()).pathname,import.meta.url))}));
  await page.route(origin+'/fixture',route=>route.fulfill({contentType:'text/html',body:
    '<script src="/storage/legacy-store.js"></script><script src="/storage/snapshot.js"></script><script src="/ai/core-client.js"></script>'}));
  await page.goto(origin+'/fixture');
  const result=await page.evaluate(async bootstrap=>{
    const client=globalThis.SnowPhoneModelClient;
    await client.connectCore(bootstrap);
    const library=client.libraryStore({source:'sqlite'});
    const legacy=globalThis.SnowPhoneLegacyStore.createStore();
    legacy.replaceRaw(JSON.stringify({roles:[]}));
    await legacy.books('readwrite',store=>store.put({id:'idb-book',title:'IndexedDB 原书',format:'txt',text:'原书📖',anchor:1}));
    const archive=await globalThis.SnowPhoneSnapshot.capture(legacy,globalThis.location.origin);
    await library.importBackup(archive);
    const original=await library.book('idb-book');
    const fromIdb=await library.body('idb-book',original.version);
    const text='📚\r\n原文'.repeat(300000);
    const id='large-book';
    const created=await library.createBook({operationId:crypto.randomUUID(),id,book:{title:'大书',format:'txt'},text});
    const content=await library.body(id,created.result.version);
    const shelf=await library.shelf();
    return {fromIdb,matches:content===text,length:content.length,textInShelf:shelf.some(item=>Object.hasOwn(item.book,'text'))};
  },bootstrap);
  assert.deepEqual(result,{fromIdb:'原书📖',matches:true,length:1800000,textInShelf:false});
});
