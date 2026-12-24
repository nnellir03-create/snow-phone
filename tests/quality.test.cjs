const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const read = name => readFileSync(join(__dirname, '..', name), 'utf8');
const plan = () => import('../scripts/quality-plan.mjs');

test('quality runs once for a PR, keeps main acceptance and fails closed on missing checks', () => {
  const yaml = read('.github/workflows/quality.yml');
  assert.match(yaml, /push:\s+branches: \[main\]/);
  for (const event of ['pull_request', 'workflow_dispatch', 'merge_group']) assert.match(yaml, new RegExp('^  ' + event + ':', 'm'));
  assert.doesNotMatch(yaml, /paths-ignore:|continue-on-error:|pull_request_target:/);
  assert.match(yaml, /\n  quality:\s*\n\s+if: always\(\)/);
  assert.match(yaml, /needs: \[plan, checks\]/);
  assert.match(yaml, /needs\.plan\.result/);
  assert.match(yaml, /needs\.checks\.result/);
  assert.match(yaml, /fail-fast: false/);
  assert.match(yaml, /npm run test:browser:install\r?\n\s+if ! node .*chromium\.launch.*; then\s+npm run test:browser:install -- --with-deps\s+fi/);
  for (const step of yaml.matchAll(/uses: (\S+)/g)) assert.match(step[1], /@[a-f0-9]{40}$/);
  assert.ok(yaml.includes('npm install --global npm@' + require('../package.json').engines.npm));
  for (const step of ['npm ci --omit=optional', 'npm --prefix server ci', 'npm run test:browser:install -- --with-deps'])
    assert.ok(yaml.includes(step));
});

test('only regular Markdown changes in a verified PR can take the lightweight path', async () => {
  const { docsOnly } = await plan();
  const raw = (name, modes='100644 100644', change='M') => ':' + modes + ' 123abcd 987abcd ' + change + '\0' + name + '\0';
  const docs = raw('README.md') + raw('docs/archive/合成 记录.md','000000 100644','A') + raw('docs/old.md','100644 000000','D');
  const pr = (value) => docsOnly('pull_request',value);
  assert.ok(pr(docs));
  for (const path of ['server/README.md','android/XIAOMI.md','deploy/f34/README.md','ai/amber/README.md','CONTRIBUTING.md'])
    assert.ok(pr(docs + raw(path)),path);
  for(const event of ['push','workflow_dispatch','merge_group',''])assert.equal(docsOnly(event,docs),false);
  for (const value of ['',raw('server/src/main.ts')+docs,raw('src/old.js','100644 000000','D')+docs,
    raw('docs/tool.js'),raw('docs/fake.md','100644 120000','T'),raw('docs/fake.md','100755 100755'),
    raw('docs/line\nREADME.md'),raw('docs/../work.md'),raw('/docs/file.md'),raw('docs//file.md'),
    raw('docs/.md'),raw('scripts/setup.md.js'),raw('.github/workflows/check.yml'),docs.slice(0,-1)])
    assert.equal(pr(value),false,value);
});

test('CI assigns every server file and each integration family once, including future additions', async () => {
  const { targets, serverPlan } = await plan();
  assert.ok(read('.github/workflows/quality.yml').includes('target: ['+targets.join(', ')+']'));
  assert.deepEqual(targets.slice(-2),['server-8','server-9']);
  assert.equal(require('../server/package.json').scripts.test, 'tsc -p tsconfig.json && node --test tests/*.test.mjs');
  const files = readdirSync(join(__dirname,'../server/tests')).filter(name=>name.endsWith('.test.mjs'));
  files.push('future example.test.mjs');
  const groups = targets.filter(target=>target!=='browser').map(target=>serverPlan(target,files));
  assert.throws(()=>serverPlan('server-0',files));
  const heavy=['account-browser','business-cutover','daily-flow','couple-reading-flow','archived-chat-browser',
    'character-daily','amber-browser','agent-wake-actions','music-app-browser'];
  assert.equal(new Set(heavy.map(name=>groups.findIndex(g=>g.ordinary.includes(name+'.test.mjs')))).size,heavy.length);
  const ordinary=groups.flatMap(group=>group.ordinary);
  const special=['browser-tool-bridge.test.mjs','character-wake.test.mjs'];
  assert.deepEqual([...ordinary,...special].sort(),files.sort());
  for(const file of special){
    assert.throws(()=>serverPlan('server-1',files.filter(name=>name!==file)));
    const filters=groups.map(group=>name=>group.filters[file].every(option=>{
      const [flag,pattern]=option.split('=');
      return new RegExp(pattern).test(name)===(flag==='--test-name-pattern');
    }));
    const counts=filters.map(()=>0);
    for(const name of ['B2a browser','B2c accepted','B2d browser','F304E1','F304E2','F304E2 protected publish','B2d browser','PRIVATE queued note','F304D2','F304F','F305','openai-compatible',
      'openai-compatible F3 garden browser','PRIVATE offline board','PRIVATE star trail match',
      'PRIVATE music direct','PRIVATE calendar add','PRIVATE instant signed note','backend runs after Chromium',
      'PRIVATE simulated character funds','PRIVATE star trail','future case','测试 🌱','']){
      const matches=filters.map(filter=>filter(name));
      assert.equal(matches.filter(Boolean).length,1,name);
      counts[matches.indexOf(true)]++;
    }
    assert.ok(counts.every(n=>n>0));
  }
});

test('Node executes each integration case exactly once across all CI groups', async t=>{
  const { spawnSync }=require('node:child_process');
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync }=require('node:fs');
  const { pathToFileURL }=require('node:url');
  const { targets }=await plan();
  const root=mkdtempSync(join(require('node:os').tmpdir(),'ci-test-'));
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:4}));
  const tests=join(root,'server','tests');
  mkdirSync(tests,{recursive:true});
  const names={
    'business-cutover.test.mjs':['Media reuse case','User cards case','future cutover'],
    'browser-tool-bridge.test.mjs':['F304C case','B2a case','F304E1 case','F304E2 case','F304E2 protected publish','B2d browser','F305 case','B2c case',
      'openai-compatible F3 garden browser','other bridge case'],
    'character-wake.test.mjs':['backend runs after exit','PRIVATE calendar day','PRIVATE music direct','PRIVATE instant signed note',
      'PRIVATE offline board','PRIVATE star trail match','PRIVATE simulated character funds','PRIVATE queued note','other wake case']
  };
  for(let i=1;i<targets.length;i++)names['ordinary-'+i+'.test.mjs']=['ordinary '+i];
  for(const [file,labels] of Object.entries(names)){
    writeFileSync(join(tests,file), "import test from 'node:test'; import {appendFileSync} from 'node:fs';\n"+
      "for(const label of "+JSON.stringify(labels)+")test(label,()=>appendFileSync(import.meta.filename+'.ran',label+'\\n'));");
  }
  const src=pathToFileURL(join(__dirname,'../scripts/quality-plan.mjs')).href;
  const env={...process.env,TMP:root,TEMP:root,TMPDIR:root};
  delete env.NODE_TEST_CONTEXT;
  for(const group of targets.slice(1)){
    const script='import {runServerGroup} from '+JSON.stringify(src)+'; await runServerGroup('+JSON.stringify(group)+')';
    const result=spawnSync(process.execPath,['--input-type=module','-e',script],{cwd:root,env,encoding:'utf8'});
    assert.equal(result.status,0,result.stderr+result.stdout);
  }
  for(const [file,labels] of Object.entries(names)){
    const actual=readFileSync(join(tests,file+'.ran'),'utf8').trim().split('\n');
    assert.deepEqual(actual.sort(),labels.sort(),file);
  }
});
