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
const page=await browser.newPage({viewport:{width:390,height:780},hasTouch:true});page.setDefaultTimeout(5000);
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
   b={...b,reads:data.reads,enabled:!data.disable,configured:!data.disable,unlimited:!!data.unlimited,access:Object.fromEntries((data.access||[]).map(x=>[x.role,x.tasks])),selected:(data.access||[]).map(x=>x.role)};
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
assert.equal(await form.locator('[name=money],[name=calls],[name=perRequest],[name=expires]').count(),0);
const picker=form.locator('dialog[data-budget-picker]');
const choose=form.locator('[data-budget-choose]').last();
await form.locator('[type=submit]').tap();
await picker.waitFor({state:'visible'});
assert.equal(calls.length,0);
const memory=picker.locator('[data-task=memory]');
const read=picker.locator('[data-wake-read]');assert.equal(await read.inputValue(),'');assert.equal(await read.isDisabled(),true);
await memory.tap();
await picker.locator('[data-budget-cancel]').tap();
assert.equal(await memory.isChecked(),false);
await choose.tap();
await memory.tap();
await picker.locator('[data-task=idle]').tap();
await read.selectOption('calendar.read');
await picker.locator('[data-budget-apply]').tap();
assert.match(await choose.innerText(),/Example/);
assert.equal(calls.length,0);
await form.locator('[type=submit]').tap();
await page.waitForFunction(()=>globalThis.document.querySelector('#ownerBudgetForm [data-task=memory]')?.checked);
assert.equal(calls.length,1);
assert.deepEqual(calls[0].reads,{a:'calendar.read'});
assert.equal(calls[0].unlimited,true);
assert.equal(calls[0].money,undefined);
assert.equal(calls[0].access[0].role,'a');
assert.deepEqual(calls[0].access[0].tasks.sort(),['event','habit','idle','memory']);
await form.locator('[data-budget-stop]').tap();
await page.waitForFunction(()=>globalThis.document.querySelector('#ownerBudgetForm [data-task=memory]')?.checked===false);
assert.deepEqual(calls[1],{disable:true});console.log('browser budget pass');
}finally{await browser.close();app.server.closeAllConnections();await app.close()}
