import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync,symlinkSync,linkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initialize} from '../../scripts/init-business.mjs';
import {openAuthority} from '../dist/business/authority.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {accountArchives} from '../dist/core/account-archives.js';
import {hash} from '../dist/memory/ob.js';

async function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'snow-vault-')),owner='synthetic',folder=join(root,owner);
  const app=Fastify(),origin='https://phone.example';
  t.after(async()=>{await app.close();rmSync(root,{recursive:true,force:true})});
  const business=join(folder,'business');
  mkdirSync(business,{recursive:true});
  await initialize(business);
  new ConfigRepository(join(folder,'models.sqlite3'),true).close();
  const {repo}=await openAuthority(business);
  const base=role=>join(folder,'memory',hash('space-'+role+'\0'+role));
  try{
    const db=repo.enableMemory();
    repo.transaction(()=>{
      for(const role of ['A','B']){
        db.prepare("INSERT INTO profiles VALUES('char',?,?,1,'{}')").run(role,role==='A'?1:2);
        db.prepare('INSERT INTO memory_runtime_registry(role_id,space,archived) VALUES(?,?,?)').run(role,'space-'+role,+(role==='B'));
        mkdirSync(join(base(role),'vault','nested'),{recursive:true});
        writeFileSync(join(base(role),'owner'),hash((role==='A'?'snow-phone':'nellie')+'-memory-v1:'+JSON.stringify(['space-'+role,role])));
        writeFileSync(join(base(role),'vault','nested','note.md'),role+' synthetic');
      }
    });
  }finally{repo.close()}
  let stamp;
  const api=accountArchives(root,origin,app,{identify:()=>owner,replaced:()=>stamp,replace:(_,s)=>{stamp=s}},
    async(_,work)=>{await work();return true});
  await api.ready;
  const pointer=()=>JSON.parse(readFileSync(join(business,'active.json'))).generation;
  async function transfer(action,payload=Buffer.alloc(0),account=owner){
    const {token}=api.ticket(owner,pointer(),action==='clear'?{action,role:'A'}:{action});
    return app.inject({method:'POST',url:'/api/accounts/data/transfer',payload,headers:{
      origin,host:'phone.example','content-type':'application/octet-stream','x-sp-transfer':token,'x-sp-account':account}});
  }
  return {transfer,base,pointer};
}
test('registered and archived Vault bytes survive transfer and only the cleared role disappears',async t=>{
  const {transfer,base}=await fixture(t);
  assert.equal((await transfer('export',undefined,'peer')).statusCode,403);
  const save=await transfer('export');
  assert.equal(save.statusCode,200);
  const note=role=>join(base(role),'vault','nested','note.md');
  assert.equal((await transfer('clear')).statusCode,200);
  assert.equal(existsSync(base('A')),false);
  assert.equal(readFileSync(note('B'),'utf8'),'B synthetic');
  assert.equal((await transfer('import',save.rawPayload)).statusCode,200);
  for(const role of ['A','B'])assert.equal(readFileSync(note(role),'utf8'),role+' synthetic');
});
for(const kind of ['unregistered','sidecar','owner','symlink','hardlink'])test('unsafe Vault blocks replacement and export: '+kind,async t=>{
  const {transfer,base,pointer}=await fixture(t);
  const save=await transfer('export');
  assert.equal(save.statusCode,200);
  const original=pointer(),file=join(base('B'),'vault','nested','note.md');
  if(kind==='unregistered'){
    mkdirSync(join(base('C'),'vault'),{recursive:true});
    writeFileSync(join(base('C'),'vault','orphan'),'keep');
  }else if(kind==='sidecar')writeFileSync(join(base('B'),'aux.index'),'keep');
  else if(kind==='owner')writeFileSync(join(base('B'),'owner'),'wrong');
  else (kind==='symlink'?symlinkSync:linkSync)(file,join(base('B'),'vault','link'));
  for(const op of ['export','clear','import']){
    assert.equal((await transfer(op,op==='import'?save.rawPayload:undefined)).statusCode,400,op);
    assert.equal(pointer(),original);
    assert.equal(readFileSync(file,'utf8'),'B synthetic');
    assert.ok(existsSync(base('A')));
  }
});
