import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import * as selection from '../dist/core/tool-selection.js';

const ask='刚才那把伞多少钱？告诉我就好，别再买一次。';
function fixture(t,question=ask,food=false){
  const repo=new ProfileRepository(':memory:'),db=repo.db;
  t.after(()=>repo.close());
  const grants=repo.appGrants(true);
  db.exec("INSERT INTO imports(digest,summary,apps_summary,life_summary,social_summary,conversation_summary) VALUES('mock','{}','{}','{}','{}','{}')");
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:0,value:{behavior4:true}});
  repo.save('char','r',0,{name:'R'},randomUUID(),randomUUID());
  const domain=food?'takeout':'shopping',title=food?'柚子茶':'折叠雨伞',turn=randomUUID(),id='gift-'+turn;
  grants.allow('r',domain+'.order');
  const put=(key,n,author,text,turnId)=>db.prepare('INSERT INTO messages (role_id,id,ordinal,author,revision,turn_id,payload) VALUES(?,?,?,?,1,?,?)')
    .run('r',key,n,author,turnId,JSON.stringify({text,author,turnId,createdAt:n}));
  put('source',1,'user','送我一份礼物',turn);
  repo.apps.apply(randomUUID(),{action:'checkout',role:'r',domain,id,walletRevision:0,
    value:{id,roleId:'r',recipientId:'user',payment:'character',createdAt:2,...(food?
      {total:17,status:'delivering',deliverAt:20,items:[{name:title,quantity:1,price:12}],packing:2,fee:3}:
      {lines:[{id:'item',title,cents:3990,qty:1}],arrivesAt:20})},
    messages:[{id:'card',role:'r',value:{author:'char',text:'送给你的模拟订单 · '+title,createdAt:2,[food?'deliveryOrderId':'shopOrderId']:id}}]});
  put('reply',3,'char','已经送出。',turn);
  put('now',6,'user',question,'current');
  const chat=(limit=2)=>repo.conversations.chatContext({role:'r',id:'now'},'current',question,limit);
  return {db,chat,put,title,tool:'read_'+domain+'_orders'};
}

for(const food of [false,true])test('a verified '+(food?'meal':'gift')+' projects only the paid price and rechecks access',t=>{
  const {db,chat,title,tool}=fixture(t,food?'刚才那杯茶多少钱？':ask,food);
  const context=chat();
  let granted=true;
  const before=db.prepare('SELECT total_changes() AS n').get().n;
  const price=context.recentOrderPrice?.(name=>granted&&name===tool);
  assert.deepEqual(JSON.parse(JSON.stringify(price??null)),{tool,title,cents:food?1700:3990});
  assert.equal(price.verify(),true);
  granted=false;
  assert.equal(price.verify(),false);
  assert.equal(context.recentOrderPrice(()=>false),undefined);
  assert.equal(chat(0).recentOrderPrice?.(()=>true),undefined);
  assert.equal(db.prepare('SELECT total_changes() AS n').get().n,before);
});

test('price intent cannot enable general app reads or treat a purchase refusal as permission',()=>{
  const input={current:{text:ask},history:[]};
  assert.equal(selection.canReadAppSnapshot(input,['presents']),false);
  assert.equal(selection.recentOrderPriceIntent?.(input),true);
  for(const text of ['帮我再买一次','那把伞多少钱？','刚才那两单多少钱？','刚才那单多少钱？再买一个','刚才那单多少钱？不要查订单','刚才那单多少钱？保密'])
    assert.equal(selection.recentOrderPriceIntent({...input,current:{text}}),false,text);
});

for(const question of ['刚才那本书多少钱？','刚才那单多少钱？不要查订单','刚才那单多少钱？保密','刚才那单多少钱？再下单'])
  test('no projection for '+question,t=>{
    const {chat}=fixture(t,question);
    assert.equal(chat().recentOrderPrice(()=>true),undefined);
  });

for(const [label,sql] of Object.entries({
  current:"UPDATE messages SET payload=json_set(payload,'$.revoked',1) WHERE id='now'",
  status:"UPDATE orders SET payload=json_set(payload,'$.status','cancelled')",
  withdrawn:"UPDATE messages SET payload=json_set(payload,'$.revoked',1) WHERE id='card'",
  deleted:"UPDATE messages SET deleted=1 WHERE id='card'",
  replaced:"UPDATE messages SET replaced_by_attempt='other' WHERE id='card'",
  imported:"UPDATE messages SET source_ordinal=1 WHERE id='card'",
  source:"UPDATE messages SET turn_id='other' WHERE id='source'",
  otherRole:"UPDATE orders SET payload=json_set(payload,'$.roleFunds.role','other')",
  amount:"UPDATE orders SET payload=json_set(payload,'$.roleFunds.delta',-1)",
  product:"UPDATE orders SET payload=json_set(payload,'$.lines[0].title','other')",
  cancelled:"UPDATE orders SET deleted=1",
  ambiguous:"INSERT INTO messages(role_id,id,ordinal,revision,author,payload) SELECT role_id,'extra',4,1,author,payload FROM messages WHERE id='card'"
}))test('stale or invalid card fails closed · '+label,t=>{
  const {db,chat}=fixture(t);
  const price=chat().recentOrderPrice(()=>true);
  assert.ok(price);
  db.exec(sql);
  assert.equal(price.verify(),false);
  if(label==='current')assert.throws(()=>chat(),{code:'business_message_source_mismatch'});
  else assert.equal(chat().recentOrderPrice?.(()=>true),undefined);
});

test('a delivery notice is not another purchase and the built context must include the card',t=>{
  const {db,chat}=fixture(t);
  db.exec(`INSERT INTO messages(role_id,id,ordinal,revision,author,payload)
    SELECT role_id,'notice',4,1,author,json_set(payload,'$.kind','shopArrived','$.createdAt',4) FROM messages WHERE id='card'`);
  const context=chat();
  const visible=new Map(context.history.map(m=>[m.ref.id,m.ref]));
  assert.equal(context.recentOrderPrice(()=>true,visible)?.cents,3990);
  visible.delete('card');
  assert.equal(context.recentOrderPrice(()=>true,visible),undefined);
});

test('a quoted older message cannot silently select the latest gift',t=>{
  const {db,chat}=fixture(t);
  db.exec(`UPDATE messages SET payload=json_set(payload,'$.quotes',json('[{"id":"reply"}]')) WHERE id='now'`);
  assert.equal(chat().recentOrderPrice(()=>true),undefined);
});

test('a different domain cannot satisfy a meal question',t=>{
  const {chat}=fixture(t,'刚才那份外卖多少钱？');
  assert.equal(chat().recentOrderPrice(()=>true),undefined);
});

test('a previous refusal or a newer turn keeps the old price out',t=>{
  const {chat,put}=fixture(t);
  put('deny',0,'user','不要查我的订单','old');
  assert.equal(chat().recentOrderPrice(()=>true),undefined);
  put('other',4,'user','换个话题','next');
  assert.equal(chat(1).recentOrderPrice(()=>true),undefined);
});
