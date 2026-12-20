import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:net';
import {chromium} from 'playwright';
import snapshot from '../../storage/snapshot.js';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {importCandidate,auditCandidate} from '../dist/business/migration-audit.js';
import {openAuthority,publishCandidate} from '../dist/business/authority.js';
import {backupLibrary} from '../dist/business/library-backup.js';

test('PRIVATE desktop install on the real phone entry uses authenticated same-origin assets and browser-specific actions',async t=>{
  const socket=createServer();
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
  const {port}=socket.address();
  await new Promise(resolve=>socket.close(resolve));
  const root=await mkdtemp(join(tmpdir(),'sp-install-')),live=join(root,'live'),base=join(root,'base');
  let app,browser;
  t.after(async()=>{await browser?.close();await app?.close();await rm(root,{recursive:true,force:true})});
  const seed=new ProfileRepository(join(root,'seed'),join(root,'media'));
  const input=await snapshot.capture({readRaw:()=>JSON.stringify({roles:[{id:'a',name:'Example'}],user:{name:'Sample'},settings:{systemLanguage:'zh-CN'},messages:[]}),books:async()=>[]},'synthetic');
  try{await importCandidate(seed,input,()=>{});await backupLibrary(seed,base)}finally{seed.close()}
  await publishCandidate(live,base,await auditCandidate(base,input,root));
  const authority=await openAuthority(live);
  app=createCore({authority,port,repository:new ConfigRepository(':memory:'),bootstrap:randomUUID(),transport:()=>{throw Error('Unexpected provider')}});
  const url=await app.listen({host:'127.0.0.1',port});
  browser=await chromium.launch();
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await page.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort());
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Page.enable');
  await page.goto(url+'/?test=private');
  await page.locator('[data-go=settings]').first().waitFor({timeout:7000});
  const link=page.locator('link[rel=manifest]');
  const details=await cdp.send('Page.getInstallabilityErrors');
  t.diagnostic('Browser installability: '+JSON.stringify(details.installabilityErrors));
  assert.equal(await link.evaluate(x=>new URL(x.href).origin),url);
  assert.equal(await link.getAttribute('crossorigin'),'use-credentials');
  const manifest=await page.request.get(await link.evaluate(x=>x.href));
  assert.equal(manifest.status(),200);
  assert.match(manifest.headers()['content-type'],/application\/manifest\+json/);
  const spec=await manifest.json();
  assert.equal(spec.name,'Snow Phone');
  assert.equal(spec.display,'standalone');
  assert.equal(spec.id,'/');
  assert.equal(spec.scope,'/');
  assert.equal(spec.start_url,'/');
  for(const size of [192,512,180]){
    const src=size===180?await page.locator('link[rel=apple-touch-icon]').getAttribute('href'):spec.icons.find(x=>x.sizes===size+'x'+size)?.src;
    assert.equal(new URL(src,url).origin,url);
    const rsp=await page.request.get(new URL(src,url).href);
    assert.equal(rsp.status(),200);
    assert.match(rsp.headers()['content-type'],/image\/png/);
    const png=await rsp.body();
    assert.equal(png.readUInt32BE(16),size);
    assert.equal(png.readUInt32BE(20),size);
    assert.equal(await page.evaluate(async src=>{const img=new globalThis.Image();img.src=src;await img.decode();return img.naturalWidth},src),size);
  }
  const info=await cdp.send('Page.getAppManifest');
  assert.equal(info.errors.filter(e=>e.critical).length,0);
  assert.equal(new URL(info.url).origin,url);
  assert.deepEqual((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors,[]);
  await page.locator('[data-go=settings]').first().tap();
  const button=page.locator('[data-action=installSnowPhone]'),help=page.locator('#snowPhoneInstallHelp');
  await button.tap({timeout:7000});
  assert.match(await help.innerText(),/Chrome/);
  await page.evaluate(()=>{Object.defineProperty(navigator,'userAgent',{configurable:true,value:'Mozilla/5.0 (Linux; Android 15) Chrome/145.0 Mobile Safari/537.36 EdgA/145.0'})});
  await button.tap();
  assert.match(await help.innerText(),/Edge.*(?:添加到手机|Add to phone)/);
  assert.doesNotMatch(await help.innerText(),/Chrome/);
  const visibleHelp=await help.evaluate(el=>{
    const box=el.getBoundingClientRect();
    return new Promise(resolve=>{
      const watch=new globalThis.IntersectionObserver(([entry])=>{
        watch.disconnect();
        resolve(entry.intersectionRect.height>=box.height-1);
      });
      watch.observe(el);
    });
  });
  assert.ok(visibleHelp,'Edge instructions should be in view after tapping the button');
  await page.evaluate(()=>{Object.defineProperty(navigator,'userAgent',{configurable:true,value:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/605.1.15'})});
  await button.tap();assert.match(await help.innerText(),/Safari/);
  await page.evaluate(()=>{
    const e=new Event('beforeinstallprompt',{cancelable:true});
    globalThis.choices=0;e.prompt=async()=>{globalThis.choices++;return {outcome:'dismissed'}};
    globalThis.dispatchEvent(e);
  });
  await button.tap();await button.tap();
  assert.equal(await page.evaluate(()=>globalThis.choices),1);
  assert.deepEqual(await page.evaluate(()=>globalThis.caches.keys()),[]);
});
