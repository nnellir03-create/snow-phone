import {appFactory} from './app-source.mjs';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';

const line={id:'product-a',cents:125,qty:2,title:'样品'};
const photo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lUkAAAAASUVORK5CYII=';
const seed={roles:[{id:'a'},{id:'b'}],note:' 旧便签 ',notes:[],
  worldbooks:[{id:'wb',name:'原规则',enabled:true,roles:['a'],entries:[{id:'entry',text:'  原文\n规则 ',keywords:['触发'],enabled:true,unknown:2}]}],
  musicImport:[{id:'s',originalId:'001',title:'原曲',streamUrl:'https://example.invalid/temp',extra:1}],
  sharedMusicPlaylists:{a:{title:'共创',tracks:[{id:'second'},{id:'first'},{id:'first'}]}},
  shopping:{cart:[{...line,selected:true}],addresses:[{id:'here'}],orders:[{id:'old',lines:[{...line,photo}],roleId:'a',createdAt:9}]},
  deliveryOrders:{take:{id:'take',roleId:'b',total:0.71,items:[{name:'原菜单',price:0.71}],status:'pending'}},
  wallet:{balanceCents:2000,ledger:[{id:'opening',cents:1000},{id:'takeout:old',cents:-71},{id:'grant',cents:2}]},
  messages:[{id:'saved-review',role:'a',author:'char',text:'原有热评'},{id:'used',role:'a',author:'user',text:'已经保存'}],
  inspectedPhones:{a:{content:{photos:[{photo}]}}},inspectLikes:{a:{caption:true}},inspectCards:{a:{image:photo}},inspectSent:{'["a","某",""]':[{text:'原文'}]},
  generatedDeliveryShops:[{title:'菜单'}],deliveryNames:{0:'旧名字'},reelSaves:{'a|example':true},
  settings:{behavior7:true,momentsImages:false,font:'device-only',weatherLocation:'device-only',token:'synthetic-secret'}};

function archive(data=seed){
  const payload=JSON.stringify({source:'synthetic',createdAt:'2035-06-04T00:00:00Z',raw:JSON.stringify(data),books:['array',0,[]]});
  return {format:'snow-phone-backup',version:1,payload,sha256:createHash('sha256').update(payload).digest('hex')};
}
async function fixture(t,{filename=':memory:',root,enabled=true}={}){
  const origin='http://127.0.0.1:18765',bootstrap='synthetic_apps_bootstrap_123456789';
  const repo=enabled?new ProfileRepository(filename,root):undefined;
  let calls=0;
  const app=createCore({port:18765,bootstrap,businessProfiles:repo,repository:new ConfigRepository(':memory:'),
    transport:()=>{calls++;throw Error('Unexpected model request');}});
  t.after(()=>app.close());
  const headers={origin,host:new URL(origin).host};
  const open=await app.inject({url:'/api/v1/b2/session',method:'POST',headers:{...headers,authorization:'Bearer '+bootstrap}});
  assert.equal(open.statusCode,200);
  headers.cookie=open.headers['set-cookie'].split(';')[0];
  headers['x-snow-csrf']=open.json().csrf;
  return {app,repo,calls:()=>calls,request:(method,path,payload,override={})=>
    app.inject({method,url:'/api/v1/business'+path,payload,headers:{...headers,...override}})};
}
const read=async request=>(await request('GET','/remaining-apps')).json();
const save=(request,command,operationId=randomUUID())=>request('PUT','/remaining-apps',{operationId,command});
async function imported(request,data=seed){
  const response=await request('POST','/apps-import',archive(data));
  assert.equal(response.statusCode,200,response.body);
  return response.json();
}
test('PRIVATE chat appearance and role weather choices persist without importing device or location data',async t=>{
  const {request,calls}=await fixture(t);
  const extras={systemLanguage:'zh-CN',language:'English',background:'暖杏色',
    weatherByRole:{a:false,b:true,missing:true},weatherLocation:{city:'Example City'},
    chatWallpaper:'synthetic-only',font:'device-only',token:'example'};
  await imported(request,{...seed,settings:{...seed.settings,...extras}});
  const current=async()=>(await read(request)).apps.find(r=>r.id==='settings');
  const first=await current();
  // The on-disk import contract stays unchanged. New choices come from the active page.
  assert.deepEqual(first.value,{behavior7:true,momentsImages:false,language:'English'});
  const command={action:'edit',kind:'app',id:'settings',revision:first.revision,value:{...first.value,...extras}};
  const operation=randomUUID();
  assert.equal((await save(request,command,operation)).statusCode,200);
  assert.equal((await save(request,command,operation)).statusCode,200);
  const after=await current();
  assert.deepEqual(after.value,{...first.value,background:'暖杏色',systemLanguage:'zh-CN',weatherByRole:{a:false,b:true}});
  assert.equal(after.revision,first.revision+1);
  assert.equal((await save(request,command)).statusCode,409);
  assert.equal((await save(request,{...command,revision:after.revision,value:{...after.value,background:'浅紫色',systemLanguage:'en'}})).statusCode,200);
  assert.deepEqual((await current()).value,{...after.value,background:'浅紫色',systemLanguage:'en'});
  assert.equal(calls(),0);
});
test('desktop choices only persist from bounded page writes and survive an older settings writer',async t=>{
  const {request,calls}=await fixture(t);
  const desktop={appOrder:['habit-steps',null,'感知','X 论坛'],desktopLayoutVersion:5,desktopPageCount:3,
    desktopHideLabels:true,desktopCompact:true,desktopLayoutLocked:false,desktopCardStack:false,
    desktopCardPages:{board:1,video:-1,music:0},desktopTileOrder:[['music',3,0,1,2],['board',4]],
    cards:['board','recent','ourDays'],desktopCardHeights:{board:560,ourDays:0},
    appIconStyles:{'感知':{shape:'circle',tone:'dark'}},fontColor:'#aBb123'};
  await imported(request,{...seed,...desktop,settings:{...seed.settings,...desktop}});
  const current=async()=>(await read(request)).apps.find(r=>r.id==='settings');
  let row=await current();
  const base={behavior7:true,momentsImages:false};
  assert.deepEqual(row.value,base);
  const write=async value=>{
    const response=await save(request,{action:'edit',kind:'app',id:'settings',revision:row.revision,value});
    assert.equal(response.statusCode,200,response.body);
    row=await current();
  };
  await write({...base,...desktop});
  assert.deepEqual(row.value,{...base,...desktop});
  await write({...base,font:13});
  assert.deepEqual(row.value,{...base,...desktop,font:13});
  for(const invalid of [
    {desktopHideLabels:1,desktopCompact:'yes',desktopLayoutLocked:null,desktopCardStack:'false',
      desktopCardPages:{board:64},desktopTileOrder:[[3],['video',3]]},
    {desktopCardPages:{unknown:2},desktopTileOrder:[['other']]},
    {appOrder:['secret'],desktopPageCount:Number.MAX_SAFE_INTEGER,desktopLayoutVersion:8,
      cards:['ourDays','board','board'],desktopCardHeights:{board:-1},fontColor:'url(example)',
      appIconStyles:{'感知':{shape:'square',tone:'dark',token:'example'}}},
    {appOrder:Array(4096).fill(null),desktopPageCount:1.5,cards:['ourDays','board','private'],
      desktopCardHeights:{recent:10,board:561},appIconStyles:{'private':{shape:'circle',tone:'light'}}},
    {appOrder:['通讯','通讯'],appIconStyles:{'通讯':{shape:'unsupported',tone:'light'}}}
  ]){
    await write({...base,font:13,...invalid});
    assert.deepEqual(row.value,{...base,...desktop,font:13});
  }
  assert.equal(calls(),0);
});
test('PRIVATE chat appearance accepts only supported presets, locales and boolean choices for current roles',async t=>{
  const {request}=await fixture(t);
  await imported(request);
  const current=async()=>(await read(request)).apps.find(r=>r.id==='settings');
  const first=await current();
  const value={...first.value,systemLanguage:'other',background:'url(https://example.invalid)',weatherByRole:{a:'true',b:false,missing:true}};
  assert.equal((await save(request,{action:'edit',kind:'app',id:'settings',revision:first.revision,value})).statusCode,200);
  assert.deepEqual((await current()).value,{...first.value,weatherByRole:{b:false}});
});
test('E2.6 imports all supported app state, preserves facts, scopes worldbooks and replays no history',async t=>{
  const {request,calls}=await fixture(t);
  assert.equal((await request('GET','/remaining-apps')).statusCode,409);
  const legacy=await fixture(t,{enabled:false});
  assert.equal((await legacy.request('GET','/remaining-apps')).statusCode,404);
  assert.equal((await request('POST','/apps-import',archive(),{'x-snow-csrf':'invalid'})).statusCode,403);
  assert.equal((await request('POST','/apps-import',{...archive(),sha256:'0'.repeat(64)})).statusCode,400);
  const result=await imported(request);
  assert.equal(result.apps.summary.ledger,3);
  assert.equal(result.apps.summary.issues,1);
  assert.equal(result.conversation.summary.messages,2);
  assert.equal((await imported(request)).apps.replayed,true);
  const state=await read(request);
  const fields=Object.fromEntries(state.apps.map(row=>[row.id,row.value]));
  assert.deepEqual(state.worldbooks[0].value,seed.worldbooks[0]);
  assert.deepEqual(state.playlists[1].value,seed.sharedMusicPlaylists.a);
  assert.deepEqual(state.playlists[0].value.tracks,[{id:'s',originalId:'001',title:'原曲',extra:1}]);
  assert.deepEqual(fields.inspectedPhones,seed.inspectedPhones);
  assert.deepEqual(fields.inspectLikes,seed.inspectLikes);
  assert.deepEqual(fields.inspectSent,seed.inspectSent);
  assert.deepEqual(fields.settings,{behavior7:true,momentsImages:false});
  assert.equal(fields.note,seed.note);
  assert.equal(fields['notes-present'],true);
  assert.deepEqual(state.notes,[]);
  assert.deepEqual(state.orders[0].value,seed.shopping.orders[0]);
  assert.deepEqual(state.orders[1].value,seed.deliveryOrders.take);
  assert.deepEqual(state.wallet.ledger,seed.wallet.ledger);
  assert.equal(state.wallet.balance,931);
  assert.equal(calls(),0);
});
test('checkout uses one transaction for order, debit, receipt, cart and messages; conflicts and concurrent replays',async t=>{
  const {request}=await fixture(t);
  await imported(request);
  const shopping={action:'checkout',id:'new-shop',role:'a',domain:'shopping',value:{lines:[line],createdAt:20,recipientId:'char:a'},
    walletRevision:1,cart:{revision:1,ids:['product-a']},messages:[]};
  const id=randomUUID();
  const [first,second]=await Promise.all([save(request,shopping,id),save(request,shopping,id)]);
  assert.equal(first.statusCode,200,first.body);
  assert.equal(second.statusCode,200,second.body);
  assert.deepEqual([first.json().replayed,second.json().replayed].sort(),[false,true]);
  assert.equal((await save(request,{...shopping,id:'different'},id)).statusCode,409);
  assert.equal((await save(request,{...shopping,id:'stale'})).statusCode,409);
  const takeout={action:'checkout',id:'meal',role:'a',domain:'takeout',value:{payment:'self',total:1.25,status:'delivering',items:[{price:1.25}]},
    walletRevision:2,messages:[{id:'used',role:'a',value:{author:'user',text:'下单',deliveryOrderId:'meal'}}]};
  const failed=await save(request,takeout);
  assert.equal(failed.statusCode,409,failed.body);
  const afterFailure=await read(request);
  assert.equal(afterFailure.wallet.balance,681);
  assert.equal(afterFailure.orders.some(row=>row.id==='meal'),false);
  assert.deepEqual(afterFailure.apps.find(row=>row.id==='shopping').value.cart,[]);
  const accepted=await save(request,{...takeout,messages:[{...takeout.messages[0],id:'new-message'}]});
  assert.equal(accepted.statusCode,200,accepted.body);
  const [one,two]=await Promise.all(['meal-one','meal-two'].map(id=>save(request,{...takeout,id,walletRevision:3,
    messages:[{id:id+'-m',role:'a',value:{author:'user',text:'下单',deliveryOrderId:id}}]})));
  assert.deepEqual([one.statusCode,two.statusCode].sort(),[200,409]);
  assert.equal((await read(request)).wallet.balance,431);
});
test('Proxy takeout acceptance stays outside both ledgers, including on replay',async t=>{
  const {request}=await fixture(t);
  await imported(request);
  const order={action:'checkout',id:'proxy',role:'b',domain:'takeout',
    value:{payment:'proxy',status:'pending',total:0.71,items:[{price:0.71,quantity:1}],createdAt:12},walletRevision:1,
    messages:[{role:'b',id:'proxy-in',value:{author:'user',deliveryOrderId:'proxy',text:'订单'}}]};
  const created=await save(request,order);
  assert.equal(created.statusCode,200,created.body);
  const accept={action:'order',id:'proxy',revision:1,value:{status:'delivering',deliverAt:456},
    messages:[{role:'b',id:'agree',value:{author:'char',text:'同意代付'}}]};
  const id=randomUUID();
  const result=await save(request,accept,id);
  assert.equal(result.statusCode,200,result.body);
  assert.equal((await save(request,accept,id)).json().replayed,true);
  const after=await read(request);
  const value=after.orders.find(row=>row.id==='proxy').value;
  assert.equal(after.wallet.balance,931);
  assert.equal(value.status,'delivering');
  t.diagnostic(JSON.stringify({status:value.status,recipientBalance:after.wallet.balance,payerDelta:value.roleFunds?.delta??null}));
  assert.equal(value.roleFunds,undefined);
  assert.deepEqual(after.wallet.ledger,seed.wallet.ledger);
});
test('User purchase preserves item title in the persisted expense detail',async t=>{
  const {request}=await fixture(t);
  await imported(request);
  const shopping={action:'checkout',id:'new-shop',role:'a',domain:'shopping',value:{lines:[line],createdAt:20,recipientId:'char:a'},
    walletRevision:1,cart:{revision:1,ids:['product-a']},messages:[]};
  const result=await save(request,shopping);
  assert.equal(result.statusCode,200,result.body);
  const after=await read(request);
  const expense=after.wallet.ledger.find(r=>r.id==='shopping:new-shop');
  assert.equal(after.wallet.balance,681);
  assert.equal(expense.cents,-250);
  t.diagnostic(JSON.stringify({amount:expense.cents,title:expense.title}));
  assert.equal(expense.title,line.title);
});
test('takeout proxy decline and transfer preserve status, messages and balance atomically',async t=>{
  const {request,repo,calls}=await fixture(t);
  await imported(request);
  const order={action:'checkout',id:'proxy',role:'b',domain:'takeout',
    value:{payment:'proxy',status:'pending',total:0.71,items:[{price:0.71,quantity:1}]},walletRevision:1,
    messages:[{role:'b',id:'proxy-in',value:{author:'user',deliveryOrderId:'proxy',text:'订单'}}]};
  const created=await save(request,order);
  assert.equal(created.statusCode,200,created.body);
  const decline={action:'order',id:'proxy',revision:1,value:{status:'declined'},
    messages:[{role:'b',id:'decline',value:{author:'char',text:'拒绝代付'}}]};
  const changed=await save(request,decline);
  assert.equal(changed.statusCode,200,changed.body);
  assert.equal((await read(request)).orders.find(row=>row.id==='proxy').value.status,'declined');
  assert.equal((await save(request,{...decline,revision:2,value:{status:'completed'}})).statusCode,409);
  assert.equal((await read(request)).wallet.balance,931);
  const entry={action:'ledger',revision:1,value:{id:'transfer:send',cents:-50,kind:'transfer',createdAt:4},
    messages:[{role:'b',id:'transfer-msg',value:{author:'user',kind:'transfer',transferId:'send',transferCents:50,text:'原文'}}]};
  const transfer=await save(request,entry);
  assert.equal(transfer.statusCode,200,transfer.body);
  assert.equal((await save(request,{...entry,revision:2})).statusCode,409);
  assert.equal(repo.conversations.get('b','transfer-msg').profile.text,'原文');
  assert.equal((await read(request)).wallet.balance,881);
  assert.equal(calls(),0);
});
const transferCard=role=>({role,id:'card-'+role,value:{kind:'transfer',transferId:'x',transferCents:10,author:'user',text:'转账'}});
for(const [name,command] of Object.entries({
  salary:{action:'ledger',revision:1,value:{id:'salary:arbitrary',kind:'salary',cents:600000},messages:[]},
  multiRole:{action:'ledger',revision:1,value:{id:'transfer:x',kind:'transfer',cents:-10},messages:[transferCard('a'),transferCard('b')]},
  duplicateCard:{action:'ledger',revision:1,value:{id:'transfer:x',kind:'transfer',cents:-10},messages:[transferCard('a'),{...transferCard('a'),id:'second'}]},
  mixedCart:{action:'checkout',domain:'takeout',id:'mixed',role:'a',walletRevision:1,cart:{revision:1,ids:[line.id]},
    value:{payment:'self',status:'delivering',total:1,items:[{price:1}],lines:[line]},
    messages:[{role:'a',id:'mixed-card',value:{author:'user',text:'订单',deliveryOrderId:'mixed'}}]}
})){
  test('rejects '+name+' without changing business rows or receipts',async t=>{
    const {request,repo}=await fixture(t);
    await imported(request);
    const before=await read(request);
    const op=randomUUID();
    const result=await save(request,command,op);
    assert.equal(result.statusCode,400,result.body);
    assert.deepEqual(await read(request),before);
    assert.equal(repo.conversations.list('a',20).items.length,2);
    assert.equal(repo.conversations.list('b',20).items.length,0);
    assert.equal((await save(request,{action:'edit',kind:'note',id:'test',revision:0,value:{body:'ok'}},op)).statusCode,200);
  });
}
test('same digest upgrade preserves both order cards and corresponding debit after ID collision',async t=>{
  const {request,repo}=await fixture(t);
  const data={...seed,deliveryOrders:{old:{...seed.deliveryOrders.take,id:'old'}},
    messages:[{role:'a',id:'shop',shopOrderId:'old',author:'user',text:'购物'},
      {role:'b',id:'meal',deliveryOrderId:'old',author:'user',text:'外卖'}]};
  assert.equal((await request('POST','/conversation-import',archive(data))).statusCode,200);
  await imported(request,data);
  const state=await read(request);
  const meal=state.orders.find(row=>row.domain==='takeout');
  assert.equal(repo.conversations.get('a','shop').profile.shopOrderId,'old');
  assert.equal(repo.conversations.get('b','meal').profile.deliveryOrderId,meal.id);
  assert.equal(state.wallet.ledger[1].orderId,meal.id);
  assert.equal(state.wallet.ledger[1].id,'takeout:old');
  assert.equal((await imported(request,data)).apps.replayed,true);
});

test('ambiguous same-role cards preserve the original in quarantine and keep both orders',async t=>{
  const {request,repo}=await fixture(t);
  const old=seed.shopping.orders[0];
  const data={...seed,shopping:{...seed.shopping,orders:[old,old]},
    messages:[{role:'a',id:'ambiguous',shopOrderId:'old',author:'user',text:'购物'}]};
  const result=await imported(request,data);
  assert.equal(result.apps.summary.issues,3);
  assert.equal((await read(request)).orders.filter(row=>row.domain==='shopping').length,2);
  const card=repo.conversations.get('a','ambiguous').profile;
  assert.equal(card.shopOrderId,undefined);
  assert.equal(card.text,'购物');
});
for(const scenario of ['wrong-role','object-key','self','self-name']){
  test('legacy order projection: '+scenario,async t=>{
    const {request,repo}=await fixture(t);
    const shop=scenario==='self-name'?{id:'old',recipient:'User',lines:[line]}:scenario==='self'?{id:'old',recipientId:'user',lines:[line]}:seed.shopping.orders[0];
    const data={...seed,shopping:{orders:[shop]},deliveryOrders:{old:{...seed.deliveryOrders.take,id:'internal'}},
      messages:[{role:'b',id:'card',author:'user',text:'原文',...(scenario==='object-key'?{deliveryOrderId:'old'}:{shopOrderId:'old'})}]};
    assert.equal((await request('POST','/conversation-import',archive(data))).statusCode,200);
    await imported(request,data);
    const client={};
    vm.runInNewContext(readFileSync(new URL('../../ai/core-client.js',import.meta.url),'utf8'),client);
    const state=client.SnowPhoneModelClient.remainingAppsStore({source:'sqlite'}).project(await read(request));
    const card=repo.conversations.get('b','card').profile;
    state.roles=seed.roles;
    state.messages=[card];
    const {isSelfShopOrder}=appFactory('shopping')({state,view:new EventTarget()});
    const visible=appFactory('conversation')({state,isSelfShopOrder}).messages('b');
    if(scenario.startsWith('self'))assert.equal(visible.length,0);
    if(scenario==='wrong-role')assert.equal(visible[0].shopOrderId,undefined);
    if(scenario==='object-key')assert.equal(state.deliveryOrders[visible[0].deliveryOrderId]?.roleId,'b');
    assert.equal(card.text,'原文');
  });
}
test('stable missing and duplicate IDs, unresolved scopes quarantined, failed import restarts cleanly',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'snow-phone-e26-'));
  const filename=join(folder,'business.sqlite');
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const first=await fixture(t,{filename});
  const direct=new DatabaseSync(filename);
  direct.exec("CREATE TRIGGER simulate_abort BEFORE INSERT ON notes BEGIN SELECT RAISE(ABORT,'synthetic'); END;");
  const data={...seed,notes:[{id:'same',body:'相同'},{id:'same',body:'相同'},{body:'相同'}],
    worldbooks:[...seed.worldbooks,{id:'unsafe',roles:['missing'],entries:[{text:'不得扩大范围'}]}]};
  try{
    assert.equal((await first.request('POST','/apps-import',archive(data))).statusCode,500);
    assert.equal(first.repo.source(),'legacy');
    direct.exec('DROP TRIGGER simulate_abort');
  }finally{direct.close();await first.app.close();}
  const after=await fixture(t,{filename});
  const result=await imported(after.request,data);
  assert.equal(result.apps.summary.issues,2);
  const state=await read(after.request);
  assert.equal(new Set(state.notes.map(row=>row.id)).size,3);
  assert.deepEqual(state.notes.map(row=>row.value.body),['相同','相同','相同']);
  assert.deepEqual(state.worldbooks.map(row=>row.id),['wb']);
  await after.app.close();
  const restarted=await fixture(t,{filename});
  assert.deepEqual(await read(restarted.request),state);
  await restarted.app.close();
});
test('E2.5 media staging reused for remaining app owners after an existing library import',async t=>{
  const root=mkdtempSync(join(tmpdir(),'snow-phone-e26-media-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const {request}=await fixture(t,{root});
  const library=await request('POST','/library-import',archive());
  assert.equal(library.statusCode,200,library.body);
  const result=await imported(request);
  assert.equal(result.library.replayed,true);
  assert.ok(result.appMedia.imported>=2);
  const state=await read(request);
  const record=state.orders.find(row=>row.id==='old').value.lines[0].photo;
  assert.match(record,/^snow-phone-media:/);
  const file=await request('GET','/media?id='+record.slice('snow-phone-media:'.length));
  assert.equal(file.statusCode,200,file.body);
  assert.deepEqual(file.rawPayload,Buffer.from(photo.split(',')[1],'base64'));
  assert.equal((await imported(request)).appMedia,undefined);
});
test('SQLite browser projection retains legacy note fallback and passes unchanged worldbook input to the existing selector',async t=>{
  const {request}=await fixture(t);
  const {notes,...withoutNotes}=seed;
  const data={...withoutNotes,worldbooks:[{id:'wb',name:'规则',enabled:true,roles:['a'],scenes:['chat'],depth:1,budget:40,entries:[
    {id:'entry',name:'词',content:'保留原文😀',keywords:['触发'],enabled:true,mode:'keyword'},
    {id:'off',name:'禁用',content:'不可注入',enabled:false,mode:'always'}]}]};
  await imported(request,data);
  const snapshot=await read(request);
  const browser={};
  vm.runInNewContext(readFileSync(new URL('../../ai/core-client.js',import.meta.url),'utf8'),browser);
  const client=browser.SnowPhoneModelClient;
  const legacy={read(){}};
  assert.equal(client.remainingAppsStore({legacy}),legacy);
  const projected=client.remainingAppsStore({source:'sqlite'}).project(snapshot);
  assert.equal(Object.hasOwn(projected,'notes'),false);
  assert.equal(projected.note,data.note);
  assert.deepEqual(JSON.parse(JSON.stringify(projected.worldbooks)),data.worldbooks);
  const createWorldbook=appFactory('worldbook',{structuredClone});
  const inject=(books,role,history,budget)=>createWorldbook({state:{worldbooks:books},view:new EventTarget()})
    .worldbookContext('chat',role,history,budget);
  assert.equal(inject(projected.worldbooks,'a',['触发'],120),inject(data.worldbooks,'a',['触发'],120));
  assert.match(inject(projected.worldbooks,'a',['触发'],120),/保留原文😀/);
  assert.equal(inject(projected.worldbooks,'b',['触发'],120),'');
  assert.equal(inject(projected.worldbooks,'a',['触发','其他'],120),'');
  assert.equal(inject(projected.worldbooks,'a',['触发'],1),'');
});

test('PRIVATE agent checkout requires live role grants, persists once and never spends user funds or cart',async t=>{
  const {request,repo}=await fixture(t);
  await imported(request);
  const store=repo.appGrants();
  const before=await read(request);
  for(const domain of ['takeout','shopping']){
    const id=randomUUID(),field=domain==='shopping'?'shopOrderId':'deliveryOrderId';
    const order={action:'checkout',id,role:'a',domain,walletRevision:1,
      value:{id,roleId:'a',recipientId:'user',payment:'character',createdAt:10,...(domain==='shopping'?
        {lines:[{...line,qty:1}],arrivesAt:20}:{total:1,status:'delivering',deliverAt:20,items:[{quantity:1,price:1}]})},
      messages:[{id:randomUUID(),role:'a',value:{author:'char',text:'gift',[field]:id}}]};
    const denied=await save(request,order);assert.equal(denied.statusCode,403,denied.body);
    store.allow('a',domain+'.order');
    const detached=structuredClone(order);
    delete detached.messages[0].value[field];
    assert.equal((await save(request,detached)).statusCode,400);
    assert.equal((await read(request)).orders.length,before.orders.length+(domain==='shopping'?1:0));
    const accepted=await save(request,order);
    assert.equal(accepted.statusCode,200,accepted.body);
    assert.equal((await save(request,order)).statusCode,409);
    store.remove('a',domain+'.order');
  }
  const after=await read(request);
  assert.equal(after.orders.length,before.orders.length+2);
  const debits=after.orders.filter(o=>o.value.payment==='character').map(o=>o.value.roleFunds);
  assert.equal(debits.length,2);
  assert.ok(debits.every(d=>d?.role==='a'&&d.delta<0&&Number.isInteger(d.bank)));
  assert.deepEqual(after.wallet,before.wallet);
  assert.deepEqual(after.apps.find(a=>a.id==='shopping'),before.apps.find(a=>a.id==='shopping'));
});

test('role wallet uses the same available funds for transfers and gifts, rejects overdrafts and duplicate postings',async t=>{
 const {request,repo}=await fixture(t);
 await imported(request,{...seed,inspectedPhones:{a:{content:{funds:{bank:150,savings:1000,cash:50}}}}});
 repo.appGrants().allow('a','takeout.order');
 const account={role:'a',bank:150,savings:1000,cash:50};
 const gift=()=>{const id=randomUUID();return {action:'checkout',id,role:'a',domain:'takeout',walletRevision:1,
    value:{id,roleId:'a',recipientId:'user',payment:'character',createdAt:10,total:1,status:'delivering',deliverAt:20,items:[{quantity:1,price:1}],roleFunds:{...account,delta:-100}},
    messages:[{id:randomUUID(),role:'a',value:{author:'char',text:'gift',deliveryOrderId:id}}]};};
 const order=gift(),key=randomUUID();
 const invalid=gift();
 invalid.value.roleFunds.bank=100000;
 assert.equal((await save(request,invalid)).statusCode,409);
 const result=await save(request,order,key);
 assert.equal(result.statusCode,200,result.body);
 assert.equal((await save(request,order,key)).statusCode,200);
 assert.equal((await save(request,gift())).statusCode,409);
 const transfer=(n,revision=1)=>{
  const id='char-gift:a:'+randomUUID();
  return {action:'ledger',revision,value:{id:'transfer:'+id,kind:'transfer',cents:n,roleFunds:{...account,delta:-n}},
   messages:[{role:'a',id:randomUUID(),value:{author:'char',kind:'transfer',text:'Gift',transferId:id,transferCents:n}}]};
 };
 assert.equal((await save(request,transfer(10))).statusCode,403);
 repo.appGrants().allow('a','wallet.gift');
 assert.equal((await save(request,transfer(51))).statusCode,409);
 const forged=transfer(10);forged.value.roleFunds.bank=100000;
 assert.equal((await save(request,forged)).statusCode,409);
 const small=await save(request,transfer(50));
 assert.equal(small.statusCode,200,small.body);
 assert.equal((await read(request)).wallet.balance,981);
 assert.equal((await save(request,transfer(1,2))).statusCode,409);
 const missing=gift();
 delete missing.value.roleFunds;
 assert.equal((await save(request,missing)).statusCode,409);
});
