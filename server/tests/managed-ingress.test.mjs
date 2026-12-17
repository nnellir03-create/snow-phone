import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
const temporary=async t=>{
  const root=await mkdtemp(join(tmpdir(),'snow-isolated-'));
  t.after(()=>rm(root,{recursive:true,force:true}));return root;
};
for(const [name,extra] of [
  ['private proxy',{SP_PRIVATE_MODE:'unix'}],
  ['other synthetic host',{SP_F2_TEST:'synthetic-v1'}],
  ['production scope',{SP_SCOPE:'prod'}]
])test('managed fixture rejects '+name+' before touching config or sockets',async t=>{
  const root=await temporary(t);
  const result=spawnSync(process.execPath,[fileURLToPath(new URL('../dist/core/index.js',import.meta.url))],{
    windowsHide:true,timeout:12000,encoding:'utf8',env:{SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,
      HOME:root,USERPROFILE:root,LOCALAPPDATA:root,TMP:root,TEMP:root,TMPDIR:root,
      SNOW_PHONE_MUSIC_PORT:'18944',SNOW_PHONE_SYNTHETIC_ONLY:'1',SNOW_PHONE_BUSINESS_ROOT:join(root,'live'),
      SNOW_PHONE_SYNTHETIC_PROOF:join(root,'independent.json'),...extra}});
  assert.equal(result.status,1);
  assert.match(result.stderr,/Conflicting synthetic startup/);
  assert.equal(existsSync(join(root,process.platform==='win32'?'Snow Phone':'.local')),false);
});
