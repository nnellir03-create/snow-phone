import {test} from 'node:test';
import assert from 'node:assert/strict';
import {appFactory} from './app-source.mjs';
import {canOfferTakeout,declinesSpending,spendsFunds} from '../dist/core/tool-selection.js';

function pageTools(context={}){
  return appFactory('activity')(context);
}
const spending=['place_takeout_order','place_shopping_order','give_user_simulated_money','send_takeout_gift','send_shopping_gift','respond_takeout_proxy'];
const history=text=>[{role:'user',text},...Array.from({length:11},()=>({role:'assistant',text:'Ordinary conversation.'}))];
for(const where of ['server','page']){
  test(where+' blocks explicit prior spending refusals for old and MCP tools without dropping reads',()=>{
    const env=pageTools();
    for(const old of ['以后别给我点奶茶','我不想你替我买礼物','以后不要给我送礼','不需要你给我转账','我不同意你给我转账','我拒收你的转账','我不授权你替我下单',
      '我不要任何礼物','不用给我点外卖','I decline your transfer.',"Please don't buy gifts for me.",'No more payments.']){
      const messages=history(old);
      const tools=new Map([...spending,'read_takeout_orders'].map(name=>[name,async()=>{}]));
      if(where==='server'){
        for(const name of tools.keys())if(spendsFunds(name)&&declinesSpending('今天下雨了',messages))tools.delete(name);
      }else env.removeDeclinedSpending(tools,'今天下雨了',messages);
      assert.deepEqual([...tools.keys()],['read_takeout_orders'],old);
    }
  });
}
test('past catalog requests do not suppress later food orders',()=>{
  const offer=old=>canOfferTakeout({current:{text:'帮我点一份午餐'},history:history(old)});
  assert.equal(offer('不用推荐外卖了'),true);
  assert.equal(offer('不要点开菜单'),true);
  assert.equal(offer('以后别给我点奶茶'),false);
});

test('past lookups, recommendations, unrelated refusals and assistant text do not veto a new request',()=>{
  const env=pageTools();
  for(const old of ['请别点开菜单','只看菜单','我只想查看上次转账记录','只推荐商品','看看订单','先查余额','不用推荐外卖了','我不饿',
    '不要发朋友圈','别告诉我钱包余额','Just check my orders.','I decline the invitation.','No need to recommend food.']){
    const prior=[...history(old),{role:'assistant',text:'不要给我送礼'}];
    assert.equal(declinesSpending('礼物就选那盏台灯',prior),false,old);
    const tools=new Map(spending.map(name=>[name,async()=>{}]));
    env.removeDeclinedSpending(tools,'礼物就选那盏台灯',prior);
    assert.deepEqual([...tools.keys()],spending,old);
  }
});
function noteTurn(){
  let confirmations=0;
  const state={roles:[{id:'a'}],settings:{behavior4:true},notes:[{title:'Synthetic',body:'雪'.repeat(80)+'第二段'}]};
  const env={saveVersion:{raw:JSON.stringify(state)}},reference={bindingId:'test',revision:1};
  const {appToolHandlers}=appFactory('app-tools',{SnowPhoneLegacyStore:{parseState:JSON.parse}})({
    state,pageWrites:env,route:{roleId:'a',page:'chat'},player:{},chatJobs:new Map(),
    toolBindingApi:{appToolBinding:reference},appToolGranted:new Map([['notes.read',Infinity]]),
    legacyStore:{requireVersion:version=>assert.equal(version,env.saveVersion)},
    hasForegroundTools:()=>true,privateNotes:source=>source.notes,privateReads:[],sharedGardenVersion:()=>null,
    privateNote:source=>{confirmations++;return source.notes[0]},
    appToolText:(text,max)=>text.slice(0,max)
  });
  const {prepareTurnHandlers}=appFactory('turn-actions')({pageWrites:env,watchActions:()=>{}});
  const handlers=appToolHandlers('a',reference,()=>true,'note-turn');
  prepareTurnHandlers(handlers,{attempted:new Set()});
  const signal=new AbortController().signal;
  return {read:args=>handlers.get('read_notes')(args,signal),env,count:()=>confirmations};
}
test('an approved read can continue at the exact next offset, and asks again before sharing',async()=>{
  const {read,count}=noteTurn();
  const args={index:0,query:'Synthetic'};
  const page=await read(args);
  assert.equal(page.notes[0].nextOffset,80);
  assert.equal((await read({...args,offset:80})).notes[0].excerpt,'第二段');
  await assert.rejects(read({...args,offset:80}),/already_recorded/);
  assert.equal(count(),2);
});
test('a continuation cannot switch query, index, version or offset',async()=>{
  for(const next of [{index:1,offset:80},{index:0,query:'changed',offset:80},{index:0,offset:79},{index:0,offset:80}]){
    const {read,env,count}=noteTurn();
    await read({index:0});
    if(next.index===0&&next.offset===80&&!next.query)env.saveVersion={};
    await assert.rejects(read(next),/already_recorded|tool_state_conflict/);
    assert.equal(count(),1);
  }
});
