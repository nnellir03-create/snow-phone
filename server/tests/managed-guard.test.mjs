import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,rm,writeFile,truncate} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {createServer} from 'node:http';
import {auditLogs} from './managed-judge.mjs';
import {simulation} from '../dist/core/isolated-host.js';
const temporary=async t=>{
  const root=await mkdtemp(join(tmpdir(),'snow-isolated-'));
  t.after(()=>rm(root,{recursive:true,force:true}));return root;
};
test('refuse mismatched synthetic roots before configuration access',async t=>{
  const root=await temporary(t),other=await temporary(t);
  const result=spawnSync(process.execPath,[fileURLToPath(new URL('../dist/core/index.js',import.meta.url))],{
    windowsHide:true,timeout:12000,env:{SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,
      HOME:other,USERPROFILE:other,LOCALAPPDATA:other,TMP:root,TEMP:root,TMPDIR:root,
      SNOW_PHONE_MUSIC_PORT:'18944',SNOW_PHONE_SYNTHETIC_ONLY:'1',SNOW_PHONE_BUSINESS_ROOT:join(root,'live'),
      SNOW_PHONE_SYNTHETIC_PROOF:join(root,'independent.json')}});
  assert.equal(result.status,1);
  assert.equal(existsSync(join(other,process.platform==='win32'?'Snow Phone':'.local')),false);
});
test('mock forwarding preserves synthetic JSON and strips secrets and arbitrary headers',async t=>{
  let seen;
  const server=createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    seen={headers:req.headers,path:req.url,body:Buffer.concat(chunks).toString()};res.end('{}');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close()});
  const port=server.address().port;
  const send=simulation([port,port]),body='{"messages":[{"content":"Synthetic activity"}]}';
  const req={method:'POST',body:Buffer.from(body),headers:{Authorization:'Bearer fixture-0-7',cookie:'forbidden'}};
  await send(new URL('https://wake.example/test?key=forbidden'),req);
  assert.equal(seen.path,'/');assert.equal(seen.body,body);assert.equal(seen.headers['x-fixture-version'],'7');
  assert.doesNotMatch(JSON.stringify(seen),/forbidden|fixture-0-7/);
  await assert.rejects(send(new URL('https://second.example/'),req));
});
test('independent judge rejects missing samples, log disclosure and size violations',async t=>{
  const dir=await temporary(t),file=join(dir,'stdout.log');
  for(const name of ['stdout.log','stderr.log'])await writeFile(join(dir,name),'');
  assert.ok(auditLogs(dir).ok);
  await writeFile(file,'Synthetic activity');assert.ok(auditLogs(dir).leak);
  await truncate(file,10485761);assert.equal(auditLogs(dir).ok,false);
  const result=spawnSync(process.execPath,[fileURLToPath(new URL('./managed-judge.mjs',import.meta.url)),dir],{windowsHide:true});
  assert.equal(result.status,1);
});

import {link,symlink,stat,readFile,mkdir,copyFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {seed} from './managed-fixture.mjs';
for(const linuxDir of process.platform==='linux'?['snow-phone','nellie']:[''])for(const mode of ['root','database','wal','shm','journal']){
  test('reject linked synthetic '+linuxDir+' '+mode+' before touching either side',async t=>{
    const a=await seed(false);a.repo.close();a.models.close();
    const other=await temporary(t);
    t.after(()=>rm(a.root,{recursive:true,force:true}));
    let root=a.root,source=a.file,target;
    if(linuxDir){
      const folder=join(root,'.local','share',linuxDir,'config');
      await mkdir(folder,{recursive:true});
      source=join(folder,'language-model.sqlite3');
      await copyFile(a.file,source);
    }
    if(mode==='root'){
      root=join(other,'snow-isolated-abcdef');
      await symlink(a.root,root,process.platform==='win32'?'junction':'dir');
      target=join(root,source.slice(a.root.length+1));
    }else{
      if(mode!=='database'){source+='-'+mode;await writeFile(source,'test-only')}
      target=join(other,'twin');await link(source,target);
    }
    const fingerprint=async path=>{
      const s=await stat(path);
      return [s.ino,s.nlink,s.mode,s.ctimeMs,s.mtimeMs,createHash('sha256').update(await readFile(path)).digest('hex')];
    };
    const both=()=>Promise.all([source,target].map(fingerprint));
    const before=await both();
    const result=spawnSync(process.execPath,[fileURLToPath(new URL('../dist/core/index.js',import.meta.url))],{
      windowsHide:true,timeout:5000,env:{SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,
        HOME:root,USERPROFILE:root,LOCALAPPDATA:root,TMP:root,TEMP:root,TMPDIR:root,
        SNOW_PHONE_MUSIC_PORT:'18944',SNOW_PHONE_SYNTHETIC_ONLY:'1',SNOW_PHONE_BUSINESS_ROOT:join(root,'live'),
        SNOW_PHONE_SYNTHETIC_PROOF:join(root,'independent.json')}});
    assert.deepEqual(await both(),before);
    assert.equal(result.status,1);
    assert.equal(existsSync(join(root,'independent.json.lock')),false);
  });
}
