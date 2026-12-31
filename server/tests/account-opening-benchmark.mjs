import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createCore} from '../dist/core/app.js';
import {openAccount,origin} from './web-account-fixture.mjs';

const quantile=(values,p)=>values.slice().sort((a,b)=>a-b)[Math.ceil(values.length*p)-1];
test('desktop timing with independent synthetic histories',async t=>{
  const setup=performance.now();
  let serviceReadyMs;
  const {page,authority}=await openAccount(t,{user:{name:'User'},settings:{},messages:[],
    roles:['a','b','c','d'].map(id=>({id,name:id,permissions:{}}))},undefined,options=>{
      const start=performance.now(),app=createCore(options);
      app.addHook('onReady',async()=>{serviceReadyMs=Math.round(performance.now()-start)});
      return app;
    });
  const fixtureMs=Math.round(performance.now()-setup);
  await page.addInitScript(()=>{
    const seen=new Set();
    const lock=navigator.locks.request.bind(navigator.locks);
    globalThis.waits=[];
    navigator.locks.request=(name,...args)=>{
      const callback=args.pop(),start=performance.now();
      return lock(name,...args,acquired=>{
        globalThis.waits.push(performance.now()-start);
        return callback(acquired);
      });
    };
    new globalThis.MutationObserver(()=>{
      for(const [name,selector] of [['feedback','#snow-startup'],['desktop','#dock [data-go=messages]']]){
        if(!seen.has(name)&&globalThis.document.querySelector(selector)){
          seen.add(name);performance.mark(name);
        }
      }
    }).observe(globalThis.document,{childList:true,subtree:true});
  });
  const results=[];
  for(const size of [12,1200]){
    for(let i=results.length?12:0;i<size;i++){
      const id='synthetic-'+i;
      authority.repo.conversations.saveMessages('d',randomUUID(),{action:'append',messages:[{id,
        profile:{id,role:'d',text:'Synthetic '+i+' x'.repeat(128),author:'user',createdAt:1700000000000+i}}]});
    }
    const samples=[];
    for(let i=0;i<10;i++){
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      await page.locator('#dock [data-go=messages]').waitFor();
      await page.locator('#dock [data-go=messages]').click();
      await page.locator('[data-go=chat][data-role=d]').waitFor();
      samples.push(await page.evaluate(()=>{
        const mark=name=>performance.getEntriesByName(name)[0].startTime;
        const desktop=mark('desktop'),nav=performance.getEntriesByType('navigation')[0];
        const resources=performance.getEntriesByType('resource').filter(row=>row.responseEnd<=desktop);
        const timing=part=>resources.filter(row=>row.name.includes(part));
        const span=rows=>rows.length?Math.round(Math.max(...rows.map(r=>r.responseEnd))-Math.min(...rows.map(r=>r.startTime))):0;
        return {feedback:Math.round(mark('feedback')),desktop:Math.round(desktop),interactive:Math.round(performance.now()),
          html:Math.round(nav.responseStart),scripts:span(resources.filter(r=>r.initiatorType==='script')),
          session:span(timing('/settings-session')),summary:span(timing('/desktop-role')),
          lockWait:Math.round(globalThis.waits.reduce((total,n)=>total+n,0)),requests:resources.length+1,
          bytes:resources.reduce((sum,row)=>sum+row.encodedBodySize,nav.encodedBodySize)};
      }));
    }
    const summary=Object.fromEntries(Object.keys(samples[0]).map(key=>[key,[.5,.95].map(p=>quantile(samples.map(row=>row[key]),p))]));
    results.push(summary);
    t.diagnostic(JSON.stringify({fixtureMs,serviceReadyMs,size,samples:samples.length,medianAndP95:summary}));
  }
  assert.ok(results[1].requests[0]<=results[0].requests[0]+1);
});
