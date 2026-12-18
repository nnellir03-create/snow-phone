import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {createCore} from '../server/dist/core/app.js';
import {ConfigRepository} from '../server/dist/b2/repository.js';
const port=19085;
process.env.SNOW_PHONE_MUSIC_PORT=String(port);
const app=createCore({repository:new ConfigRepository(':memory:'),port,bootstrap:'temporary_synthetic_permission_123',transport:async()=>{throw Error('offline')}});
await app.listen({host:'127.0.0.1',port});
const browser=await chromium.launch();
try{
const page=await browser.newPage();page.setDefaultTimeout(5000);
await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:'+port?r.continue():r.abort());
await page.goto('http://127.0.0.1:'+port+'/snow-phone');
const open=async()=>{await page.evaluate(()=>globalThis.go('profile','demo'));await page.locator('[data-permission="11"]').evaluate(el=>el.closest('details').open=true)};
await open();
for(const id of [0,11,12,13]){
 const el=page.locator('[data-permission="'+id+'"]');
 assert.equal(await el.isChecked(),false);
 await el.click();await page.waitForFunction(i=>document.querySelector('[data-permission="'+i+'"]').checked,id);
}
await page.waitForFunction(()=>JSON.parse(localStorage.getItem('xiaoshouji-demo-v1'))?.roles?.[0]?.permissions?.[13]===true);
await page.reload();await open();
await page.evaluate(()=>{globalThis.alerts=[];globalThis.alert=text=>alerts.push(text);
const set=Storage.prototype.setItem;
Storage.prototype.setItem=function(k,v){if(k==='xiaoshouji-demo-v1')throw Error('synthetic failure');return set.call(this,k,v)};
});
const revoke=page.locator('[data-permission="11"]');
await revoke.click();
await page.waitForFunction(()=>alerts.length>0);
assert.equal(await revoke.isChecked(),true);
assert.match(await page.evaluate(()=>alerts.at(-1)),/撤权|revocation/i);
await page.reload();await open();
for(const id of [0,11,12,13]){
 const el=page.locator('[data-permission="'+id+'"]');
 assert.equal(await el.isChecked(),true);
 await el.click();await page.waitForFunction(i=>!document.querySelector('[data-permission="'+i+'"]').checked,id);
}
await page.waitForFunction(()=>JSON.parse(localStorage.getItem('xiaoshouji-demo-v1'))?.roles?.[0]?.permissions?.[13]===false);
console.log('four switches disabled initially, saved, reloaded and revoked')
}finally{await browser.close();app.server.closeAllConnections();await app.close()}
