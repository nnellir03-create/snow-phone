import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {link,lstat,rename,mkdtemp,mkdir,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openAuthority,publishRecovery} from '../dist/business/authority.js';
import {ProfileService} from '../dist/business/profile-service.js';
import {BackgroundQueue} from '../dist/core/background.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {createCore} from '../dist/core/app.js';
import {initialize} from '../../scripts/init-business.mjs';

async function empty(t){
  const root=await mkdtemp(join(tmpdir(),'g203-'));
  t.after(()=>rm(root,{force:true,recursive:true}));
  return root;
}
async function live(t){
  const root=await empty(t);
  const {generation}=await initialize(root);
  return {root,generation,dir:join(root,generation)};
}
test('T01 empty root publishes an empty E3 generation',async t=>{
  const {root,dir,generation}=await live(t);
  const a=await openAuthority(root);
  try{
    assert.equal(a.generation,generation);
    assert.deepEqual(a.repo.snapshot().rows,[]);
    for(const name of ['media','recovery-media','baseline'])await readdir(join(dir,name));
  }finally{a.repo.close();}
});

test('T02 repeated checks preserve generation and existing data',async t=>{
  const {root,generation}=await live(t);
  const a=await openAuthority(root);
  try{profiles(a.repo);}finally{a.repo.close();}
  const before=await readdir(root);
  assert.deepEqual(await initialize(root),{generation,status:'existing'});
  assert.deepEqual(await readdir(root),before);
  const next=await openAuthority(root);
  try{assert.equal(next.repo.snapshot().rows.length,3);}finally{next.repo.close();}
});
test('T03 reject unknown contents and missing history',async t=>{
  const other=await empty(t);
  await writeFile(join(other,'unknown'),'preserve');
  await assert.rejects(initialize(other),/Unknown nonempty/);
  assert.deepEqual(await readdir(other),['unknown']);
  const {root,dir}=await live(t);
  await rm(join(dir,'history.sqlite3'));
  await assert.rejects(initialize(root),/Recovery log missing/);
});
test('T04 malformed pointer is not replaced',async t=>{
  const {root}=await live(t);
  const file=join(root,'active.json');
  await writeFile(file,'{}');
  await assert.rejects(initialize(root));
  assert.equal(await readFile(file,'utf8'),'{}');
});
test('T05 refuse incompatible schema without migration',async t=>{
  const {root,dir}=await live(t);
  const file=join(dir,'snow-phone-business.sqlite3');
  const db=new DatabaseSync(file);
  db.exec('PRAGMA user_version=99');
  db.close();
  await assert.rejects(initialize(root),/Invalid generation database/);
  const check=new DatabaseSync(file,{readOnly:true});
  try{assert.equal(check.prepare('PRAGMA user_version').get().user_version,99);}finally{check.close();}
});
function profiles(repo){
  const service=new ProfileService(repo);
  for(const id of ['user','alpha','beta'])
    service.save(id==='user'?'user':'char',id,0,{name:id},randomUUID());
}
function chat(repo){
  repo.conversations.saveMessages('alpha',randomUUID(),{action:'append',messages:[
    {id:'one',profile:{author:'user',text:'Synthetic message'}}]});
}
const image=Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de','hex');
async function media(repo){
  const file=await repo.library.files.publishBytes(image,'image/png');
  repo.library.registerUpload(file);
  repo.library.setReference(randomUUID(),{kind:'profile',sub:'user',id:'user'},['avatar'],0,file);
  return file;
}
async function fixture(t){
  const root=await mkdtemp(join(tmpdir(),'g203-fixture-'));
  let repo;
  t.after(async()=>{repo?.close();await rm(root,{recursive:true,force:true});});
  await initialize(root);
  ({repo}=await openAuthority(root));
  profiles(repo);
  return repo;
}
test('T06 create user and characters',async t=>{
  assert.deepEqual((await fixture(t)).snapshot().rows.map(row=>row.id).sort(),['alpha','beta','user']);
});
test('T07 chat round trip',async t=>{
  const repo=await fixture(t);
  chat(repo);
  assert.equal(repo.conversations.get('alpha','one').profile.text,'Synthetic message');
});
test('T08 verified media bytes',async t=>{
  const repo=await fixture(t);
  assert.deepEqual(await readFile(await repo.library.files.verify(await media(repo))),image);
});
test('T09 role isolation',async t=>{
  const repo=await fixture(t);
  chat(repo);
  assert.deepEqual(repo.conversations.list('beta',10).items,[]);
  assert.throws(()=>repo.conversations.get('beta','one'));
});
test('T10 two Fastify lifetimes retain chat',async t=>{
  const {root}=await live(t);
  for(const first of [true,false]){
    const authority=await openAuthority(root);
    const app=createCore({authority,port:8765,bootstrap:randomUUID(),repository:new ConfigRepository(':memory:'),
      transport:async()=>{throw Error('No upstream');}});
    try{
      await app.ready();
      if(first){profiles(authority.repo);chat(authority.repo);}
      assert.equal(authority.repo.conversations.get('alpha','one').profile.text,'Synthetic message');
    }finally{await app.close();}
  }
});
test('T11 F2 pending task survives restart and executes once',async t=>{
  const {root}=await live(t);
  let count=0;
  const registry=new Map([['test',{enabled:()=>true,allows:()=>true,run:()=>{count++;return 'done';}}]]);
  for(let i=0;i<3;i++){
    const {repo}=await openAuthority(root);
    try{
      if(!i)profiles(repo);
      const queue=new BackgroundQueue(repo,registry);
      if(!i)assert.ok(queue.forRole('alpha').schedule({kind:'test',event:'first',due:10}));
      else queue.tick(20);
      assert.equal(count,i?1:0);
    }finally{repo.close();}
  }
});
test('T12 distinct local environments isolate business, configuration and private files',async t=>{
  const home=await empty(t);
  const roots=[];
  for(const env of ['dev','g2']){
    const parent=join(home,env);
    for(const name of ['business','config','memory','logs','backups'])await mkdir(join(parent,name),{recursive:true});
    const root=join(parent,'business');
    roots.push((await initialize(root)).generation);
    const config=new ConfigRepository(join(parent,'config','language-model.sqlite3'));
    try{
      if(env==='dev')config.save({base:'https://synthetic.invalid/',label:'Test',model:'mock',
        protocol:'openai-compatible',parameters:{},key:randomUUID()},config.read().revision,undefined,true);
      assert.equal(config.read().configs.length,env==='dev'?1:0);
    }finally{config.close();}
    const {repo}=await openAuthority(root);
    try{
      if(env==='dev'){profiles(repo);chat(repo);await media(repo);}
      else assert.deepEqual(repo.snapshot().rows,[]);
    }finally{repo.close();}
    for(const name of ['memory','logs','backups','config']){
      const marker=join(parent,name,'marker');
      if(env==='dev')await writeFile(marker,'synthetic');
      else await assert.rejects(readFile(marker),{code:'ENOENT'});
    }
  }
  assert.notEqual(roots[0],roots[1]);
});
test('T13 interrupted publication remains sealed, fresh retry succeeds',async t=>{
  for(const at of ['pending','restored','baseline','ready','active','published']){
    const root=await empty(t);
    await assert.rejects(initialize(root,step=>{if(step===at)throw Error('injected');}),/injected/);
    await assert.rejects(openAuthority(root),/Incomplete/);
    await assert.rejects(initialize(root),/Incomplete/);
  }
  assert.equal((await initialize(await empty(t))).status,'created');
});
test('T14 publish baseline and log into a new root with media',async t=>{
  const {root,dir}=await live(t);
  const {repo}=await openAuthority(root);
  let item,head;
  try{profiles(repo);chat(repo);item=await media(repo);head=repo.watermark();}finally{repo.close();}
  const restored=join(await empty(t),'restored');
  await publishRecovery(restored,join(dir,'baseline'),join(dir,'history.sqlite3'),join(dir,'recovery-media'),head);
  assert.equal((await initialize(restored)).status,'existing');
  const a=await openAuthority(restored);
  try{
    assert.equal(a.repo.conversations.get('alpha','one').profile.text,'Synthetic message');
    assert.deepEqual(await readFile(await a.repo.library.files.verify(item)),image);
  }finally{a.repo.close();}
});

test('T15 concurrent initialization publishes one generation only',async t=>{
  const root=await empty(t);
  const results=await Promise.allSettled([initialize(root),initialize(root)]);
  assert.equal(results.filter(r=>r.value?.status==='created').length,1);
  assert.equal((await readdir(root)).filter(name=>name.endsWith('.published')).length,1);
  assert.equal((await initialize(root)).status,'existing');
});
test('T16 a different host rejects the first session and bootstrap',async t=>{
  let cookie,first;
  for(const port of [18910,18911]){
    const {root}=await live(t);
    const bootstrap=randomUUID();
    const app=createCore({authority:await openAuthority(root),port,bootstrap,repository:new ConfigRepository(':memory:')});
    const host='127.0.0.1:'+port;
    const request=(method,headers)=>app.inject({method,url:'/api/v1/b2/session',headers:{host,origin:'http://'+host,...headers}});
    try{
      if(first){
        assert.equal((await request('GET',{cookie})).statusCode,401);
        assert.equal((await request('POST',{authorization:'Bearer '+first})).statusCode,401);
      }
      const res=await request('POST',{authorization:'Bearer '+bootstrap});
      assert.equal(res.statusCode,200);
      first=bootstrap;
      cookie=res.headers['set-cookie'].split(';')[0];
    }finally{await app.close();}
  }
});

// Audit names, contents and link counts on both sides of a rejected check.
async function inventory(root){
  const entries=[];
  for(const name of (await readdir(root,{recursive:true})).sort()){
    const path=join(root,name),stat=await lstat(path);
    entries.push([name,stat.nlink,stat.mtimeMs,stat.isFile()?createHash('sha256').update(await readFile(path)).digest('hex'):null]);
  }
  return entries;
}
async function unchanged(root,pattern,other){
  const dirs=other?[root,other]:[root];
  const before=await Promise.all(dirs.map(inventory));
  await assert.rejects(initialize(root),pattern);
  assert.deepEqual(await Promise.all(dirs.map(inventory)),before);
}
test('T17 reject a valid baseline from another generation',async t=>{
  const {root,dir}=await live(t);
  const other=await live(t);
  await rename(join(dir,'baseline'),join(await empty(t),'original'));
  await rename(join(other.dir,'baseline'),join(dir,'baseline'));
  await unchanged(root,/Recovery generation mismatch/);
});
for(const fault of ['directory','missing','damaged']){
  test('T18 recovery media: '+fault,async t=>{
    const {root,dir}=await live(t);
    const {repo}=await openAuthority(root);
    let file;
    try{profiles(repo);file=await media(repo);}finally{repo.close();}
    assert.equal((await initialize(root)).status,'existing');
    const mirror=join(dir,'recovery-media'),object=join(mirror,'objects',file.sha256);
    if(fault==='damaged')await writeFile(object,Buffer.alloc(image.length));
    else await rename(fault==='directory'?mirror:object,join(await empty(t),'kept'));
    await unchanged(root);
  });
}
for(const name of ['main','history','pointer','receipt','baseline']){
  test('T19 reject hard-linked '+name+' before opening SQLite',async t=>{
    const {root,generation,dir}=await live(t),other=await empty(t);
    const file={main:join(dir,'snow-phone-business.sqlite3'),history:join(dir,'history.sqlite3'),
      pointer:join(root,'active.json'),receipt:join(root,generation+'.published'),
      baseline:join(dir,'baseline','snow-phone-business.sqlite3')}[name];
    await link(file,join(other,'alias'));
    assert.equal((await lstat(file)).nlink,2);
    await unchanged(root,/Shared business file/,other);
  });
}
test('T20 immutable content-addressed media may have another link',async t=>{
  const {root,dir}=await live(t),other=await empty(t);
  const {repo}=await openAuthority(root);
  let file;
  try{profiles(repo);file=await media(repo);}finally{repo.close();}
  await link(join(dir,'media','objects',file.sha256),join(other,'object'));
  assert.equal((await initialize(root)).status,'existing');
  assert.deepEqual(await readFile(join(other,'object')),image);
});

