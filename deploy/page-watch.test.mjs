import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {randomUUID} from 'node:crypto';
import {pages} from './activity.mjs';
import {watchPage} from './page-watch.mjs';
test('Chromium: navigation positively closes one tab, missing events never imply offline',async()=>{
 const browser=await chromium.launch({args:['--disable-features=BackForwardCache']});
 try{
  const page=await browser.newPage(),id=randomUUID(),source=pages(0,0);
  let resolve;const closed=new Promise(r=>resolve=r);
  await page.route('https://example.test/**',async route=>{
   const req=route.request();
   if(req.method()==='POST'){
    const body=req.postDataJSON();
    assert.equal(body.id,id);source.event(id,body.type,Date.now());
    await route.fulfill({status:204});if(body.type==='close')resolve();return;
   }
   await route.fulfill({contentType:'text/html',body:'<html>synthetic</html>'});
  });
  await page.goto('https://example.test/');
  source.event(id,'open',Date.now());
  await page.evaluate('('+watchPage.toString()+')("'+id+'",(p,o)=>fetch(p,{method:o.method,keepalive:o.keepalive,body:JSON.stringify(o.body)}))');
  await page.waitForRequest(r=>r.method()==='POST',{timeout:4000});
  await page.waitForTimeout(150);
  assert.equal(source.sample(Date.now()).pages,1);
  await page.goto('https://example.test/next');
  await Promise.race([closed,new Promise((_,reject)=>setTimeout(()=>reject(Error('no close')),2500))]);
  assert.equal(source.sample(Date.now()).pages,0);
 }finally{await browser.close()}
});
