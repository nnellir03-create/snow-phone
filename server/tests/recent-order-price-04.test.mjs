import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ContextBuilder,LanguageScenes} from '../dist/context.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import * as selection from '../dist/core/tool-selection.js';

const ask='刚才那把伞多少钱？告诉我就好，别再买一次。';
function fixture(t,question=ask,food=false,product='折叠雨伞'){
  const repo=new ProfileRepository(':memory:'),db=repo.db;
  t.after(()=>repo.close());
  const grants=repo.appGrants(true);
  db.exec("INSERT INTO imports(digest,summary,apps_summary,life_summary,social_summary,conversation_summary) VALUES('mock','{}','{}','{}','{}','{}')");
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:0,value:{behavior4:true}});
  repo.save('char','r',0,{name:'R'},randomUUID(),randomUUID());
  const domain=food?'takeout':'shopping',title=food?'柚子茶':product,turn=randomUUID(),id='gift-'+turn;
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
  const chat=(limit=2,bytes)=>repo.conversations.chatContext({role:'r',id:'now'},'current',question,limit,bytes);
  return {db,chat,put,title,tool:'read_'+domain+'_orders'};
}

test('a gift card with the current chat label still resolves its verified price',t=>{
  const {db,chat,title,tool}=fixture(t);
  db.prepare("UPDATE messages SET payload=json_set(payload,'$.text',?),revision=revision+1 WHERE id='card'").run('送给你的礼物 · '+title);
  const price=chat().recentOrderPrice(name=>name===tool);
  assert.equal(price?.cents,3990);
  assert.equal(price.verify(),true);
});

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

const lamp='刚才那盏灯多少钱？告诉我就好，别再买一次。';
const giftRequest='那盏便携夹式阅读灯看起来正合适，你愿意把它当小礼物送我吗？';
function longChat(t,source=giftRequest,question=lamp,product='便携夹式阅读灯'){
  const {db,chat,put}=fixture(t,question,false,product);
  for(let i=0;i<120;i++)put('old'+i,i-140,i%2?'char':'user','旧消息'+i,'past'+Math.floor(i/2));
  for(let i=1;i<=8;i++){
    put('question'+i,2*i-18,'user',i===6?'等等，先别放歌了，也别发邀请，我得接个电话。':'合成问题'+i,'turn'+i);
    put('answer'+i,2*i-17,'char','合成回答'+i,'turn'+i);
  }
  db.prepare("UPDATE messages SET payload=json_set(payload,'$.text',?) WHERE id='source'").run(source);
  const context=chat(12);
  assert.ok(context.hasEarlierTurn);
  assert.equal(context.history.filter(m=>m.role==='user').length,12);
  const {chatRefs}=new ContextBuilder().build('private-chat',new LanguageScenes().get('private-chat','text'),
    {current:{id:'current',text:question},history:[]},{input:24000,settings:{history:12},chat:context});
  return {db,context,chatRefs,chat};
}

test('turn ten after 120 old messages uses the visible named gift and its paid receipt only',t=>{
  const {db,context,chatRefs,chat}=longChat(t);
  const before=JSON.stringify(context.history);
  let active=true;
  const price=context.recentOrderPrice(tool=>active&&tool==='read_shopping_orders',chatRefs);
  assert.equal(price?.cents,3990);
  assert.equal(price.verify(),true);
  assert.equal(JSON.stringify(context.history),before);
  assert.ok(!before.includes('旧消息0'));
  active=false;
  assert.equal(price.verify(),false);
  assert.equal(chat(1).recentOrderPrice(()=>true),undefined);
  const isolated=new Map([...chatRefs].filter(([,ref])=>['now','reply','card','source'].includes(ref.id)));
  assert.equal(context.recentOrderPrice(()=>true,isolated),undefined);
  const missing=new Map([...chatRefs].filter(([,ref])=>ref.id!=='card'));
  assert.equal(context.recentOrderPrice(()=>true,missing),undefined);
  active=true;
  db.exec("UPDATE orders SET payload=json_set(payload,'$.roleFunds.delta',-1)");
  assert.equal(price.verify(),false);
  assert.equal(chat(12).recentOrderPrice(()=>true),undefined);
});

test('a different named gift can be identified without a product-specific rule',t=>{
  const {context,chatRefs}=longChat(t,'请把那把折叠雨伞送给我。',ask,'折叠雨伞');
  assert.equal(context.recentOrderPrice(()=>true,chatRefs)?.title,'折叠雨伞');
});

for(const [source,question] of [['送我一份礼物',lamp],['那盏便携夹式阅读灯好看吗？',lamp],
  ['那盏别的阅读灯看起来正合适，你愿意把它当小礼物送我吗？',lamp],['他说“'+giftRequest+'”',lamp],
  [giftRequest,'刚才那单多少钱？'],[giftRequest,'刚才那盏夹子多少钱？']]){
  test('limited history needs both an actual request and a named follow-up · '+source+question,t=>{
    const {context,chatRefs}=longChat(t,source,question);
    assert.equal(context.recentOrderPrice(()=>assert.fail('unexpected lookup'),chatRefs),undefined);
  });
}
for(const boundary of ['不要翻我的订单。','订单价格要保密。','不要查订单。'+'x'.repeat(1500)]){
  test('a named gift does not override privacy or a byte limit · '+boundary.slice(0,8),t=>{
    const {db,chat}=longChat(t);
    db.prepare("UPDATE messages SET payload=json_set(payload,'$.text',?),revision=revision+1 WHERE id='question6'").run(boundary);
    const context=chat(12,1000);
    if(boundary.length>1000)assert.ok(context.historyLimited);
    assert.equal(context.recentOrderPrice(()=>assert.fail('unexpected lookup')),undefined);
  });
}

for(const history of ['等等，先别放歌了，也别发邀请，我得接个电话。','先别看歌单，也别发邀请。','这首歌的名字先别告诉别人。','刚才那首歌是秘密。']){
  test('turn ten keeps the receipt separate from music · '+history,t=>{
    const {chat,put}=fixture(t,lamp,false,'便携夹式阅读灯');
    for(let n=1;n<9;n++)put('old'+n,n-9,'user',n===6?history:'合成消息','turn'+n);
    const context=chat(20);
    assert.equal(selection.recentOrderPriceIntent({current:{text:lamp},history:context.history}),true);
    assert.equal(context.recentOrderPrice(()=>true)?.cents,3990);
  });
}

for(const refusal of ['不要翻我的订单。','不要查我的订单。','别把订单价格告诉别人。','订单是秘密。','别看歌单，也别翻我的订单。',"Don't look up my orders."]){
  test('keep price-only routing without accessing a denied order · '+refusal,t=>{
    const {chat,put}=fixture(t);
    put('deny',0,'user',refusal,'old');
    for(const limit of [2,1]){
      const context=chat(limit);
      assert.equal(selection.recentOrderPriceIntent({current:{text:ask},history:context.history}),true);
      assert.equal(context.recentOrderPrice(()=>assert.fail('must not attempt an order read')),undefined);
      if(limit===1)assert.ok(!context.history.some(m=>m.text===refusal));
    }
  });
}

test('only explicit fresh permission permits a lookup across a truncated boundary',t=>{
  const {chat,put}=fixture(t,'请查一下刚才那单多少钱？别再买一次。');
  put('deny',0,'user','不要翻我的订单。','old');
  for(const limit of [2,1]){
    const context=chat(limit);
    assert.equal(context.recentOrderPrice(()=>false),undefined);
    assert.equal(context.recentOrderPrice(()=>true)?.cents,3990);
  }
});

test('an oversized older turn cannot silently clear an order refusal',t=>{
  const {chat,put}=fixture(t);
  put('deny',0,'user','不要翻我的订单。'+'x'.repeat(1000),'old');
  const context=chat(20,256);
  assert.ok(context.historyLimited);
  assert.ok(context.history.some(m=>m.ref?.id==='card'));
  assert.equal(context.recentOrderPrice(()=>assert.fail('truncated refusal')),undefined);
});

test('quoted permission in history cannot lift a later price restriction',t=>{
  const {chat,put}=fixture(t);
  put('deny',0,'user','不要翻我的订单。举例说“请查一下刚才那单多少钱”。','old');
  assert.equal(chat().recentOrderPrice(()=>true),undefined);
});

test('a direct lookup still respects an explicit privacy boundary',t=>{
  const {chat,put}=fixture(t,'请查一下刚才那单多少钱？');
  put('deny',0,'user','订单价格要保密。','old');
  assert.equal(chat().recentOrderPrice(()=>true),undefined);
});

test('recheck invalidates the projection after a refusal is added to the source',t=>{
  const {db,chat}=fixture(t);
  const price=chat().recentOrderPrice(()=>true);
  assert.equal(price.verify(),true);
  db.exec("UPDATE messages SET revision=revision+1,payload=json_set(payload,'$.text','不要翻我的订单。') WHERE id='source'");
  assert.equal(price.verify(),false);
  assert.equal(chat().recentOrderPrice(()=>true),undefined);
});

test('an attributed or quoted request cannot restore permission',t=>{
  const {chat,put}=fixture(t,'他说“请查一下刚才那单多少钱？”');
  put('deny',0,'user','不要翻我的订单。','old');
  assert.equal(chat(1).recentOrderPrice(()=>true),undefined);
});

test('refusals from other roles are outside this conversation',t=>{
  const {db,chat}=fixture(t);
  db.exec(`INSERT INTO profiles(kind,id,ordinal,revision,payload) VALUES('char','other',1,1,'{}');
    INSERT INTO messages(role_id,id,ordinal,author,revision,payload)
      VALUES('other','deny',0,'user',1,'{"author":"user","text":"不要翻我的订单。"}')`);
  assert.equal(chat().recentOrderPrice(()=>true)?.cents,3990);
});
