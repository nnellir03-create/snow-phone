function createGiftTools({legacyStore,state,pageWrites,route,appToolText,approvePrivateAction,privateNotes,
    declinesSpending,voiceAddressText,deliveryShops,deliveryOrder,deliveryOrders,deliveryStore,
    deliveryName,deliveryItems,startDelivery,deliveryCart,rolePosting,commitAppToolFields,
    shopCatalog,shopTotal,shopDeliveryMs,shopDeliveryStage,notesEntries,uuid}){
const giftMenu=new Map([['beef-noodles',[0,0]],['scallion-noodles',[0,1]],['pork-dumplings',[1,0]],['vegetable-buns',[1,1]],['soy-milk',[1,2]],['chicken-rice',[2,0]],['tomato-beef-rice',[2,1]],['grape-tea',[3,0]],['bubble-milk',[3,1]]]);
// Direct name lookup is deterministic. Ambiguity is unavailable, never a guess.
function uniqueNamedGift(entries,name,shopName){
  const normalized=value=>String(value??'').normalize('NFKC').trim().toLocaleLowerCase();
  if(!normalized(name))return;
  const found=entries.filter(entry=>normalized(entry.matchName)===normalized(name)&&
    (!shopName||normalized(entry.matchShop)===normalized(shopName)));
  if(found.length===1)return found[0];
}
const declinesExpedite=text=>/别催|不要加急|不用加急|不加急|不要立即|别立即|do not expedite|don't expedite/i.test(text);
const backgroundAppTools=new Set(['get_calendar_events','get_upcoming_events','get_character_schedule','get_garden_status',
  'get_garden_tasks','read_daily_checkins','manage_shared_garden','tend_shared_plant','read_garden_journal',
  'create_signed_note','browse_shopping','read_shopping_orders','place_shopping_order','send_shopping_gift','expedite_shopping_gift',
  'browse_takeout','read_takeout_orders','place_takeout_order','send_takeout_gift']);
// Selections belong to the original authorized turn, regardless of the displayed screen.
function registerShopNoteTools(actions,id,turnId){
  const refs=new Map(),snapshotQueries=new Map(),t=voiceAddressText;
  const text=(value,max=40)=>appToolText(String(value??''),max);
  const matches=(query,...values)=>{
    const haystack=values.join(' ').toLocaleLowerCase();
    return (query||'').trim().toLocaleLowerCase().split(/\s+/).every(term=>haystack.includes(term));
  };
  const register=(name,scope,run)=>actions.set(name,[scope,async(args,signal,guard,event)=>{
    guard();
    const message=state.messages.find(m=>m.author==='user'&&m.role===id&&m.turnId===turnId&&!m.revoked);
    if(!message||!turnId||route.roleId!==id||!backgroundAppTools.has(name)&&(document.hidden||route.page!=='chat'))throw Error('tool_permission_denied');
    if(pageWrites.outstandingSaves||pageWrites.pendingStateSave)throw Error('tool_state_conflict');
    const version=pageWrites.saveVersion;
    await guard.permit();
    await legacyStore.requireCurrent?.();
    guard();
    if(pageWrites.saveVersion!==version||message.revoked||!state.messages.includes(message))throw Error('tool_state_conflict');
    return run(args,guard,message,event?.toolCallId?.startsWith('snapshot:')===true);
  }]);
  function list(kind,args,entries,request){
    const items=entries.filter(item=>matches(args.query,...item.keys));
    // Keep continuation offsets in the same order for the lifetime of this turn.
    if(request)snapshotQueries.set(kind,request);
    else if(!args.offset)snapshotQueries.delete(kind);
    const ranking=!args.query&&snapshotQueries.get(kind);
    if(ranking){
      const query=ranking.normalize('NFKC').toLowerCase();
      const mentioned=value=>value&&query.includes(value.normalize('NFKC').toLowerCase());
      const score=({row})=>{
        const title=row.title.replace(/ × \d+$/u,'');
        const shop=mentioned(row.shop)?3:0;
        if(mentioned(title))return 10+shop;
        if(row.status==='pending'&&/代付|proxy/i.test(query))return 9;
        if(kind==='shopping'&&row.sent&&row.status!=='delivered'&&/加急|立即送达|expedite/i.test(query))return 8;
        // A short item name such as “花瓶” can be part of a longer saved title.
        for(let i=0;i<title.length-1;i++){
          const part=title.slice(i,i+2);
          if(/^[\p{Script=Han}]{2}$/u.test(part)&&mentioned(part))return 4+shop;
        }
        if(shop)return shop;
        if(mentioned(row.category))return 2;
        return 0;
      };
      const price=/便宜|低价|省钱|最低|cheapest|lowest price/i.test(query)?1:
        /最贵|最高价|most expensive/i.test(query)?-1:0;
      items.sort((a,b)=>score(b)-score(a)||price*(a.row.cents-b.row.cents));
    }
    const start=args.offset||0,rows=[];
    for(const item of items.slice(start,start+3)){
      const ref=uuid(),row={ref,...item.row};
      if(new TextEncoder().encode(JSON.stringify([...rows,row])).length>710)break;
      rows.push(row);
      refs.set(ref,{kind,record:item.record,version:JSON.stringify(item.record),current:item.current});
    }
    const next=start+rows.length;
    return {status:'ok',total:items.length,rows,...(rows.length&&next<items.length&&{nextOffset:next})};
  }
  function select(kind,ref){
    const item=refs.get(ref);
    if(!item||item.kind!==kind)throw Error('tool_permission_denied');
    refs.delete(ref);
    if(!item.current()||JSON.stringify(item.record)!==item.version)throw Error('tool_state_conflict');
    return item.record;
  }
  const takeoutEntries=()=>{
    const dishes=[];
    for(const [shop,store] of [...deliveryShops,...(state.generatedDeliveryShops||[])].entries()){
      const label=deliveryName(shop);
      for(const [index,[title,description]] of store.menu.entries()){
        const {packing,fee,total,minutes}=deliveryCart(shop,{[index]:1});
        const cents=Math.round(total*100);
        if(!Number.isSafeInteger(cents)||cents<=0||!Number.isSafeInteger(minutes)||minutes<1)continue;
        dishes.push({keys:[label,store.category,title,description],matchName:title,matchShop:label,record:{store,shop,index},current:()=>deliveryStore(shop)===store&&deliveryName(shop)===label,
          row:{title:text(title),shop:text(label),description:text(description,48),category:text(store.category,24),
            cents,packingCents:Math.round(packing*100),deliveryCents:Math.round(fee*100),minutes}});
      }
    }
    return dishes;
  };
  register('browse_takeout','takeout.order',(args,guard,message,snapshot)=>list('dish',args,takeoutEntries(),snapshot&&message.text));
  const shoppingEntries=()=>{
    const picks=()=>state.shopping?.recommendations?.[id]||[];
    const products=[...picks(),...shopCatalog].filter(item=>item?.id&&item.title&&Number.isSafeInteger(item.cents)&&item.cents>0&&item.cents<=10000000);
    return products.map(item=>({
      keys:[item.title,item.category,item.description],matchName:item.title,record:item,current:()=>shopCatalog.includes(item)||picks().includes(item),
      row:{title:text(item.title,55),description:text(item.description,80),category:text(item.category,24),
        cents:item.cents,recommended:!shopCatalog.includes(item)}
    }));
  };
  register('browse_shopping','shopping.order',(args,guard,message,snapshot)=>list('item',args,shoppingEntries(),snapshot&&message.text));
  for(const domain of ['shopping','takeout']){
    const food=domain==='takeout',scope=domain+'.order';
    register('read_'+domain+'_orders',scope,(args,guard,message,snapshot)=>{
      const orders=()=>food?deliveryOrders():state.shopping?.orders||[];
      const rows=[];
      for(const order of orders()){
        if(order.roleId!==id||order.role&&order.role!==id)continue;
        const sent=order.payment==='character'&&order.recipientId==='user';
        if(!sent&&!(food?['self','proxy'].includes(order.payment):order.recipientId==='char:'+id))continue;
        const title=food?deliveryItems(order.items):order.lines.map(row=>row.title+' × '+row.qty).join('、');
        const cents=food?Math.round(order.total*100):shopTotal(order.lines);
        if(!Number.isSafeInteger(cents)||cents<=0)continue;
        const status=food?order.status:['preparing','shipped','delivered'][shopDeliveryStage(order)];
        const arrival=food?order.deliverAt:order.arrivesAt;
        rows.push({keys:[title,status,order.shop,order.review],record:order,current:()=>orders().includes(order),
          row:{title:text(title,54),cents,sent,status,...(Number.isSafeInteger(arrival)&&{arrival}),
            ...(food&&{shop:text(order.shop),...(order.review&&{review:text(order.review,80)})})}});
      }
      return list(domain,args,rows,snapshot&&message.text);
    });
    register('send_'+domain+'_gift',scope,async({ref,productName,dishName,shopName,deliverNow},guard,message)=>{
      if(declinesSpending(message.text)||state.wallet?.ledger?.some(e=>e.id==='transfer:char-gift:'+id+':'+turnId))
        throw Error('tool_permission_denied');
      let chosen;
      if(ref)chosen=select(food?'dish':'item',ref);
      else{
        const entry=uniqueNamedGift(food?takeoutEntries():shoppingEntries(),food?dishName:productName,food?shopName:undefined);
        if(!entry)return {status:'unavailable'};
        if(!entry.current())throw Error('tool_state_conflict');
        chosen=entry.record;
      }
      const receipt=await sendCatalogGift(id,turnId,domain,{deliverNow},guard,chosen);
      if(receipt.status!=='ok')throw Error('already_recorded');
      return receipt;
    });
  }
  register('respond_takeout_proxy','takeout.order',async({ref,decision},guard,message)=>{
    const order=select('takeout',ref);
    if(order.payment!=='proxy'||order.status!=='pending'||declinesSpending(message.text)||
      !state.messages.some(m=>m.role===id&&m.author==='user'&&m.deliveryOrderId===order.id&&!m.revoked))
      throw Error('tool_permission_denied');
    const changed={...order};
    if(decision==='accept')startDelivery(changed);
    else changed.status='declined';
    await commitAppToolFields({deliveryOrders:{...state.deliveryOrders,[order.id]:changed}},guard);
    return {status:'ok'};
  });
  register('expedite_shopping_gift','shopping.order',async({ref,onlyPending},guard,message)=>{
    if(declinesSpending(message.text)||declinesExpedite(message.text))throw Error('tool_permission_denied');
    const now=Date.now();
    const eligible=o=>o.roleId===id&&(!o.role||o.role===id)&&o.payment==='character'&&o.recipientId==='user'&&
      o.notifiedAt===undefined&&Number.isSafeInteger(o.arrivesAt)&&o.arrivesAt>now;
    let order;
    if(onlyPending===true&&!ref){
      const candidates=(state.shopping?.orders||[]).filter(eligible);
      if(candidates.length!==1)return {status:'unavailable'};
      order=candidates[0];
    }else{
      order=select('shopping',ref);
      if(!eligible(order))throw Error('tool_permission_denied');
    }
    const arrived={...order,shippedAt:Math.min(order.shippedAt||now,now),arrivesAt:now,notifiedAt:now};
    const notice={role:id,shopOrderId:order.id,kind:'shopArrived',text:'购物已送达 · '+order.lines.map(row=>row.title).join('、'),
      author:'char',createdAt:now};
    await commitAppToolFields({shopping:{...state.shopping,orders:state.shopping.orders.map(o=>o===order?arrived:o)},
      messages:[...state.messages,notice]},guard);
    return {status:'ok'};
  });
  const signed=()=>privateNotes(state,id).filter(n=>n.authorRole===id&&['chat','idle'].includes(n.source));
  const editable=n=>!n.signedAppends?.length&&!!n.updatedAt&&(n.updatedAt===n.createdAt||n.updatedAt===n.authorEditedAt);
  register('search_signed_notes','notes.read',async(args,guard,message,snapshot)=>{
    const result=list('signed',args,signed().map(n=>({keys:[n.title,n.body],record:n,current:()=>signed().includes(n),
      row:{title:text(n.title,50),excerpt:text(n.body,90),editable:editable(n)}})),snapshot&&message.text);
    if(result.rows.length)await approvePrivateAction(id,t('本次向模型分享这些署名备忘录摘录？','Share these signed note excerpts with the model this time?')+
      '\n'+result.rows.map(row=>row.title+'\n'+row.excerpt).join('\n\n'));
    return result;
  });
  for(const operation of ['edit_signed_note','set_signed_note_star']){
    register(operation,'notes.read',async(args,guard)=>{
      const note=select('signed',args.ref);
      let patch;
      if(operation==='edit_signed_note'){
        if(!editable(note))throw Error('tool_permission_denied');
        const title=args.title??note.title,body=args.text.trim();
        if(!body||body.length>400||title?.length>120)throw Error('invalid_tool_arguments');
        await approvePrivateAction(id,t('确认修改角色署名的备忘录？','Approve this revision to the signed note?')+
          '\n'+note.title+'\n'+note.body+'\n\n→ '+title+'\n'+body);
        const now=Date.now();
        patch={title,body,updatedAt:now,authorEditedAt:now};
      }else{
        await approvePrivateAction(id,(args.starred?t('收藏这条备忘录？','Star this note?'):t('取消收藏这条备忘录？','Unstar this note?'))+'\n'+note.title);
        patch={starred:args.starred};
      }
      await commitAppToolFields({notes:notesEntries().map(row=>row===note?{...row,...patch}:row)},guard);
      return {status:'ok'};
    });
  }
}
async function sendCatalogGift(roleId,turnId,domain,args,guard,chosen){
  const id='gift-'+turnId;
  if(!turnId||deliveryOrder(id)||state.shopping?.orders?.some(row=>row.id===id))return {status:'unavailable'};
  const createdAt=Date.now(),recipient=state.user?.nickname||state.user?.name||'User';
  const order={id,roleId,recipientId:'user',recipient,payment:'character',createdAt};
  const message={id:uuid(),role:roleId,author:'char',createdAt};
  const fields={messages:[...state.messages,message]};
  let title,cents;
  if(domain==='takeout'){
    const dishes=giftMenu;
    if(!chosen&&!dishes.has(args.dish))throw Error('invalid_tool_arguments');
    const [shop,index]=chosen?[chosen.shop,chosen.index]:dishes.get(args.dish);
    const {items,packing,fee,total,minutes}=deliveryCart(shop,{[index]:1});
    Object.assign(order,{shop:deliveryName(shop),items,packing,fee,total,minutes});
    startDelivery(order);
    title=items[0].name;cents=Math.round(total*100);
    fields.deliveryOrders={...state.deliveryOrders,[id]:order};
    message.deliveryOrderId=id;
  }else{
    const item=chosen||shopCatalog.find(row=>row.id===args.product);
    if(!item)throw Error('invalid_tool_arguments');
    title=item.title;cents=item.cents;
    Object.assign(order,{lines:[{...item,qty:1}],shippedAt:createdAt+shopDeliveryMs/4,arrivesAt:createdAt+shopDeliveryMs});
    if(args.deliverNow===true){
      const source=state.messages.find(m=>m.role===roleId&&m.author==='user'&&m.turnId===turnId&&!m.revoked);
      if(!source||declinesExpedite(source.text))
        throw Error('tool_permission_denied');
      order.shippedAt=order.arrivesAt=order.notifiedAt=createdAt;
    }
    const data=state.shopping||{cart:[],addresses:{},recommendations:{}};
    fields.shopping={...data,orders:[order,...(data.orders||[])]};
    message.shopOrderId=id;
  }
  order.roleFunds=rolePosting(roleId,-cents);
  message.text='送给你的礼物 · '+title;
  await commitAppToolFields(fields,guard);
  return {status:'ok',orderId:id,title,cents,...(domain==='shopping'&&order.notifiedAt&&{delivered:true})};
}

  return {giftMenu,backgroundAppTools,registerShopNoteTools,sendCatalogGift};
}
