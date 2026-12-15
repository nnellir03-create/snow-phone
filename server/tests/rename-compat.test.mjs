import assert from 'node:assert/strict';
import {mkdtemp,writeFile,mkdir,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {existingDatabase} from '../dist/business/database-path.js';
import {OBAdapter,hash} from '../dist/memory/ob.js';

test('a legacy generation remains readable but competing database names fail closed',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'snow-phone-generation-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const legacy=join(dir,'nellie-business.sqlite3');
  const current=join(dir,'snow-phone-business.sqlite3');
  assert.equal(existingDatabase(dir),current);
  await writeFile(legacy,'synthetic');
  assert.equal(existingDatabase(dir),legacy);
  await writeFile(current,'synthetic');
  assert.throws(()=>existingDatabase(dir),/Ambiguous/);
});

test('legacy OB owner fingerprints require both the exact space and character',async t=>{
  const root=await mkdtemp(join(tmpdir(),'snow-phone-owner-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await writeFile(join(root,'VERSION'),'3.6.14');
  const config={root,python:'unused',server:join(root,'unused.py')};
  const dir=join(root,hash('space\0Alpha'));
  await mkdir(dir);
  const file=join(dir,'owner');
  const old=(space,id)=>hash('nellie-memory-v1:'+JSON.stringify([space,id]));
  for(const mark of [old('other','Alpha'),old('space','Beta')]){
    await writeFile(file,mark);
    assert.throws(()=>new OBAdapter(config,'Alpha','space'),/Invalid memory owner/);
  }
  await writeFile(file,old('space','Alpha'));
  const adapter=new OBAdapter(config,'Alpha','space');
  await adapter.close();
  assert.equal(await readFile(file,'utf8'),old('space','Alpha'));
});
