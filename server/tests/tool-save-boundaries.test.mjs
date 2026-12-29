import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {phoneFactory} from './schedule-fixture.mjs';

// A manual approval or a spending permit belongs to the reviewed operation.
// Never silently replay it after a competing save.
const date='2027-01-15',time='10:00';
const calendar={date,time,title:'Coffee',utcOffsetMinutes:-new Date(date+'T'+time).getTimezoneOffset()};
for(const [tool,args] of [
  ['create_calendar_event',calendar],['append_shared_note',{text:'A second line'}],
  ['draft_user_moment',{text:'New post'}],['publish_character_moment',{text:'New post'}],
  ['draft_user_reply',{text:'New reply'}],['change_chat_theme',{theme:'lilac'}]
])test(tool+' rejects a changed page during approval without issuing a write',async()=>{
  const state={events:[],notes:[{id:'n',body:'Original'}],settings:{},posts:[{id:'p',text:'Original',comments:[]}]};
  const pageWrites={saveVersion:{}},before=structuredClone(state);
  let approved=0,writes=0;
  const approve=()=>{approved++;pageWrites.saveVersion={};};
  const actions=phoneFactory('private-actions',{})({
    state,pageWrites,uuid:randomUUID,voiceAddressText:zh=>zh,role:()=>({id:'a'}),name:()=> 'Synthetic',
    approvePrivateAction:approve,validAgreementTitle:()=>true,calendarSlotValid:()=>true,matchingAgreements:()=>[],
    canViewMoment:()=>true,choosePrivateItem:items=>items[0],
    privateNote:()=>{approve();return state.notes[0];},notesEntries:()=>state.notes,
    commitAppToolFields:async()=>{writes++;}
  });
  await assert.rejects(actions.commitPrivateAction('a',tool,args,()=>{}),/tool_state_conflict/);
  assert.equal(approved,1);
  assert.equal(writes,0);
  assert.deepEqual(state,before);
});

for(const domain of ['shopping','takeout'])test(domain+' rechecks the selected item and refuses to repeat a stale gift',async()=>{
  const turnId=randomUUID(),product={id:'pen',title:'Pen',cents:500};
  const store={menu:[['Tea','Hot',5]],category:'Drinks'};
  const state={messages:[{role:'a',author:'user',turnId,text:'A gift'}],shopping:{orders:[]},deliveryOrders:{}};
  let writes=0;
  const actions=new Map(),guard=()=>{};
  guard.permit=async()=>{};
  const tools=phoneFactory('gift-tools',{document:{hidden:false},TextEncoder})({
    state,uuid:randomUUID,pageWrites:{saveVersion:1},legacyStore:{},route:{page:'chat',roleId:'a'},
    shopCatalog:[product],deliveryShops:[store],deliveryStore:()=>store,deliveryName:()=> 'Cafe',
    deliveryCart:()=>({total:5,minutes:5,packing:0,fee:0}),declinesSpending:()=>false,
    appToolText:(text,max)=>text.slice(0,max),commitAppToolFields:async()=>{writes++;}
  });
  tools.registerShopNoteTools(actions,'a',turnId);
  const run=(name,args)=>actions.get(name)[1](args,AbortSignal.timeout(2000),guard);
  const {rows}=await run('browse_'+domain,{});
  assert.equal(rows.length,1);
  if(domain==='shopping')product.cents++;
  else store.menu[0][2]++;
  const send=()=>run('send_'+domain+'_gift',{ref:rows[0].ref});
  await assert.rejects(send(),/tool_state_conflict/);
  await assert.rejects(send(),/tool_permission_denied/);
  assert.equal(writes,0);
  assert.equal(state.messages.length,1);
});
