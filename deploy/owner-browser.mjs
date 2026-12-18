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
let b={roles:[{id:'a',name:'Example',tasks:['schedule','diary','memory','habit','event','idle']}],selected:[],scope:'a'.repeat(64),version:0,config:4,host:'example.org',model:'demo',used:0,spent:0};
let calls=[];
await page.route('**/*',async route=>{
 const req=route.request(),u=new URL(req.url());
 if(u.origin!=='http://127.0.0.1:'+port)return route.abort();
 if(u.pathname==='/snow-phone'){
  const res=await route.fetch();
  return route.fulfill({response:res,body:(await res.text()).replace('const legacyStore=SnowPhoneLegacyStore.createStore();','SnowPhoneModelClient.ownerBudget=true;const legacyStore=SnowPhoneLegacyStore.createStore();')});
 }
 if(u.pathname==='/api/v1/b2/session')return route.fulfill({json:{csrf:'fixture'}});
 if(u.pathname==='/api/v1/b2/background-budget'){
  if(req.method()==='POST'){
   const data=req.postDataJSON();calls.push(data);
   b={...b,enabled:!data.disable,configured:!data.disable,selected:data.roles||[]};
  }
  return route.fulfill({json:b});
 }
 return route.continue();
});
page.on('pageerror',err=>console.log(err.message.slice(0,120)));
await page.goto('http://127.0.0.1:'+port+'/snow-phone');
await page.locator('#dock [data-go=settings]').click();
await page.locator('[data-go=ownerBudget]').click();
const form=page.locator('#ownerBudgetForm');
await form.waitFor();
const input=k=>form.locator('[name="'+k+'"]');
assert.equal(await input('read-a').inputValue(),'');
await input('roles').check();
await input('read-a').selectOption('calendar.read');
await input('perRequest').fill('0.015');
await input('calls').fill('10');
await input('money').fill('0.15');
await input('expires').fill(new Date(Date.now()+2*86400000).toISOString().slice(0,16));
await input('confirm').check();
await form.locator('[type=submit]').click();
await page.waitForFunction(()=>document.querySelector('#ownerBudgetForm [name=roles]')?.checked&&!document.querySelector('[name=confirm]').checked);
assert.equal(calls.length,1);assert.equal(calls[0].money,150000);assert.equal(calls[0].perRequest,15000);
assert.deepEqual(calls[0].roles,['a']);assert.deepEqual(calls[0].reads,{a:'calendar.read'});
await form.locator('[data-budget-stop]').click();
await page.waitForFunction(()=>document.querySelector('#ownerBudgetForm [name=roles]')?.checked===false);
assert.deepEqual(calls[1],{disable:true});console.log('browser budget pass');
}finally{await browser.close();app.server.closeAllConnections();await app.close()}
