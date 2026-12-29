import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';

const read=name=>readFileSync(new URL('../../'+name,import.meta.url),'utf8');
test('account development build selects the authenticated account entry and independent probe',()=>{
  const recipe=read('deploy/Dockerfile.account');
  assert.match(recipe,/USER 21091:21091/);
  assert.match(recipe,/ENTRYPOINT \["node","server\/dist\/core\/account-runtime.js"\]/);
  assert.doesNotMatch(recipe,/ob\.tar|\/venv|_OB_|--from=ob|start\.py/);
  assert.match(recipe,/node deploy\/account-probe.mjs/);
  assert.match(recipe,/python:3\.12\.10/);
  assert.match(read('Dockerfile'),/COPY --from=ob/);
  assert.match(read('deploy/probe.mjs'),/SNOW_PHONE_OB_SERVER/);
  assert.match(read('deploy/start.py'),/core\/index.js/);
  execFileSync(process.execPath,['deploy/account-probe.mjs'],{cwd:new URL('../../',import.meta.url)});
});

test('account memory bundle omits standalone templates and sample data',async()=>{
  const {default:phone}=await import('../../snow-phone-music.cjs');
  const bundle=phone.readPhoneScript('/frontend/phone-memory.js',true).toString();
  const standalone=phone.readPhoneScript('/frontend/phone-memory.js',false).toString();
  assert.doesNotMatch(bundle,/旧库|localOnly|composeLetter|letterDetail|spaceGraph'.{1,4}'network|Ombre-Brain|主动遗忘|锚点|置顶|靠窗的位置|冬天的海|概念网络|定位概念|memory_letter_lock|reloadOB|createMemoryLetters|legacyUnavailable|legacyRevision|\.pinned|\.anchor\b|\.freq\b/);
  assert.match(bundle,/spaceGraph/);
  assert.match(standalone,/Ombre-Brain/);
  assert.match(standalone,/createMemoryLetters/);
  const {Script}=await import('node:vm');
  new Script(bundle);
  new Script(standalone);
});
