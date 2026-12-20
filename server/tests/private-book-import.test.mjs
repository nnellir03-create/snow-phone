import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {crc32,deflateRawSync} from 'node:zlib';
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

// Build a real EPUB without third-party test fixtures or a network dependency.
function epub(cover){
  const entries={
    mimetype:'application/epub+zip',
    'META-INF/container.xml':'<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    'book.opf':'<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uuid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>春日来信</dc:title><dc:language>zh</dc:language><dc:identifier id="uuid">synthetic</dc:identifier></metadata><manifest>'+
      (cover?'<item id="image" properties="cover-image" href="art" media-type="'+cover.type+'"/>':'')+
      '<item id="c1" href="first.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="last.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>',
    'first.xhtml':'<html xmlns="http://www.w3.org/1999/xhtml"><head><title>一</title></head><body><h1>第一章</h1><p>看见花开。</p><script>throw Error("IgnoredScript")</script></body></html>',
    'last.xhtml':'<html xmlns="http://www.w3.org/1999/xhtml"><head><title>二</title></head><body><h1>第二章</h1><p>听见鸟鸣。</p></body></html>'
  };
  if(cover)entries.art=cover.bytes;
  const u16=x=>{const b=Buffer.alloc(2);b.writeUInt16LE(x);return b;};
  const u32=x=>{const b=Buffer.alloc(4);b.writeUInt32LE(x);return b;};
  const records=[],directory=[];
  let offset=0;
  for(const [name,value] of Object.entries(entries)){
    const bytes=Buffer.from(value),method=name==='mimetype'?0:8,packed=method?deflateRawSync(bytes):bytes;
    const common=Buffer.concat([u16(20),u16(0),u16(method),u16(0),u16(33),u32(crc32(bytes)),u32(packed.length),u32(bytes.length),u16(name.length),u16(0)]);
    const file=Buffer.concat([u32(0x04034b50),common,Buffer.from(name),packed]);
    directory.push(Buffer.concat([u32(0x02014b50),u16(20),common,Buffer.alloc(10),u32(offset),Buffer.from(name)]));
    records.push(file);
    offset+=file.length;
  }
  const index=Buffer.concat(directory);
  return Buffer.concat([...records,index,u32(0x06054b50),u32(0),u16(records.length),u16(records.length),u32(index.length),u32(offset),u16(0)]);
}

async function phone(t){
  const dir=await mkdtemp(join(tmpdir(),'snow-phone-books-'));
  let browser,app;
  t.after(async()=>{
    await browser?.close();
    await app?.close();
    await rm(dir,{recursive:true,force:true,maxRetries:3});
  });
  const base=join(dir,'base'),live=join(dir,'live');
  const seed=new ProfileRepository(join(dir,'seed.sqlite3'),join(dir,'media'));
  const state={user:{name:'小雨'},roles:[{id:'a',name:'星遥',permissions:{}}],notes:[],messages:[]};
  const input=await snapshot.capture({readRaw:()=>JSON.stringify(state),books:async()=>[]},'synthetic');
  try{await importCandidate(seed,input,()=>{});await backupLibrary(seed,base);}finally{seed.close();}
  await publishCandidate(live,base,await auditCandidate(base,input,dir));
  const authority=await openAuthority(live);
  const socket=createServer();
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
  const {port}=socket.address();
  await new Promise(resolve=>socket.close(resolve));
  // Exercise the PRIVATE route allowlist with ordinary loopback authentication.
  // An unmatched request must not fall back to the legacy static server.
  const proxy={accept:req=>req.socket.remoteAddress==='127.0.0.1'&&req.headers.host==='127.0.0.1:'+port};
  let calls=0;
  app=createCore({port,authority,proxy,bootstrap:randomUUID(),repository:new ConfigRepository(':memory:'),
    transport:()=>{calls++;throw Error('Unexpected upstream');}});
  const origin=await app.listen({host:'127.0.0.1',port});
  browser=await chromium.launch();
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  page.setDefaultTimeout(8000);
  const errors=[],outbound=[],routes=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{
    const path=new URL(r.url()).pathname;
    if(path.startsWith('/book-engine/')||r.status()>=400)routes.push([path,r.status()]);
  });
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin)return route.continue();
    // Known page fonts are always blocked, even before the reader is opened.
    if((url.hostname==='fonts.googleapis.com'&&route.request().resourceType()==='stylesheet')||
       (url.hostname==='fonts.gstatic.com'&&route.request().resourceType()==='font'))return route.abort();
    outbound.push(route.request().resourceType());return route.abort();
  });
  t.after(()=>{
    assert.deepEqual({errors,outbound,calls},{errors:[],outbound:[],calls:0});
  });
  const shelf=async()=>{
    await page.goto(origin,{waitUntil:'networkidle'});
    const icon=page.locator('[data-desktop-app="阅读"]');
    if(!await icon.count())await page.locator('[data-desktop-page="1"]').tap();
    await icon.tap();
    await page.locator('.book-shelf-list').waitFor();
    await page.waitForFunction(()=>!/Loading|正在读取/.test(globalThis.document.querySelector('.book-shelf-list')?.textContent??''));
  };
  const upload=async(name,buffer)=>{
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('[data-book=import]').tap()]);
    await chooser.setFiles({name,buffer,mimeType:name.endsWith('.txt')?'text/plain':'application/epub+zip'});
    await page.waitForFunction(()=>{
      const label=globalThis.document.querySelector('.book-shelf small[role=status]')?.textContent;
      return label&&!/Importing|正在导入/.test(label);
    });
    const status=await page.locator('.book-shelf small[role=status]').innerText();
    t.diagnostic(JSON.stringify({status,routes}));
    return status;
  };
  await shelf();
  return {shelf,upload,page,routes,db:authority.repo.db,origin};
}

for(const format of ['txt','epub','svg','png','broken-cover'])test('PRIVATE Book import and reopen '+format,async t=>{
  const {shelf,upload,page,routes,db}=await phone(t);
  const txt=format==='txt';
  const cover=format==='svg'?{type:'image/svg+xml',bytes:'<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>'}:
    format==='broken-cover'?{type:'image/png',bytes:'not an image'}:
    format==='png'?{type:'image/png',bytes:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=','base64')}:undefined;
  const status=await upload(txt?'春日来信.txt':'book.epub',txt?Buffer.from('看见花开。\r\n听见鸟鸣。'):epub(cover));
  assert.match(status,/Book imported|已导入/);
  if(format==='svg'||format==='broken-cover')assert.match(status,/without.+cover|未导入封面/i);
  if(!txt)assert.deepEqual(routes,[['/book-engine/foliate.mjs',200]]);
  const item=page.locator('[data-book=open]');
  assert.equal(await item.count(),1);
  assert.equal(await item.locator('strong').innerText(),'春日来信');
  const id=await item.getAttribute('data-book-id');
  await shelf();
  await item.waitFor();
  assert.equal(await item.count(),1);
  assert.equal(await item.getAttribute('data-book-id'),id);
  if(format==='png'){
    const image=item.locator('.book-cover img');
    assert.match(await image.getAttribute('src'),/^\/api\/v1\/business\/media\?id=[a-f0-9]{64}$/);
    // A lazy image can reject decode before the browser has started its first request.
    await page.waitForFunction(()=>{
      const img=globalThis.document.querySelector('[data-book=open] .book-cover img');
      return img?.complete&&img.naturalWidth>0;
    });
    await image.evaluate(img=>img.decode());
    assert.equal(await image.evaluate(img=>img.naturalWidth),1);
  }else assert.equal(await item.locator('.book-cover img').count(),0);
  await item.tap();
  const paragraphs=page.locator('.book-pages p');
  await paragraphs.waitFor();
  const text=await paragraphs.textContent();
  assert.match(text,/看见花开。[\s\S]*听见鸟鸣。/);
  if(!txt)assert.match(text,/第一章[\s\S]*第二章/);
  assert.doesNotMatch(text,/IgnoredScript/);
  assert.equal(db.prepare('SELECT count(*) n FROM books').get().n,1);
});

test('PRIVATE Book bad archive does not save a book or open a directory',async t=>{
  const {page,upload,origin,db}=await phone(t);
  const status=await upload('empty.epub',Buffer.from('no book'));
  assert.match(status,/failed|失败/i);
  assert.match(status,/EPUB/);
  assert.equal(await page.locator('[data-book=open]').count(),0);
  assert.equal(db.prepare('SELECT count(*) n FROM books').get().n,0);
  assert.equal((await page.request.get(origin+'/book-engine/other.mjs')).status(),404);
  assert.equal((await page.request.get(origin+'/book-engine/NOTICE.txt')).status(),404);
});

test('PRIVATE Book missing module reports a reader error without a write',async t=>{
  const {page,upload,db}=await phone(t);
  await page.route('**/book-engine/foliate.mjs',route=>route.fulfill({status:404,body:''}));
  assert.match(await upload('book.epub',epub()),/reader.+(unavailable|load)|无法加载.+阅读器/i);
  assert.equal(db.prepare('SELECT count(*) n FROM books').get().n,0);
});
