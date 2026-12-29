function createDelivery({state,systemLocale,route,view,esc,pic,name,cachedPictures,avatar,backIcon,save,saveState,
    openedAt,walletRollback,runWalletTask,walletDebit,walletPaymentInfo,walletPaymentError,
    renderBubble,requestGlobalText,textRequestFailure,uiIcon,phoneText,phoneList,shopActive,
    needsArrival,render,uuid}){
const deliveryShops=[
  ['巷口面馆','面食','🍜','#ffe9c8','现煮面条与慢炖汤底',4,[
    ['红烧牛肉面','炖牛腩、青菜与宽面',26],['葱油拌面','炸葱酥配细面',16],['卤蛋','老卤慢煮',3]]],
  ['蒸笼早铺','早餐','🥟','#f8e9df','现蒸包点与热豆浆',3,[
    ['鲜肉小笼包','每份六只，随餐附醋',15],['香菇青菜包','每份两只',8],['无糖豆浆','热饮，约 300 毫升',5]]],
  ['满勺便当','简餐','🍱','#e6efce','一荤两素，配当天蒸煮的米饭',4,[
    ['照烧鸡腿饭','鸡腿、米饭、两样时蔬',28],['番茄肥牛饭','番茄汤汁与肥牛卷',32],['海带豆腐汤','清汤小份',6]]],
  ['柚子茶局','茶饮','🧋','#ffe4ae','清爽果茶与鲜奶茶',3,[
    ['满杯葡萄茉莉','茉莉绿茶与葡萄果肉',18],['黑糖珍珠鲜奶','黑糖珍珠与鲜奶',20],['柚子乌龙','清香乌龙兑柚子汁',16]]],
  ['厚角汉堡铺','汉堡','🍔','#fce0b6','厚切肉饼、现炸鸡排和薯条',5,[
    ['双层牛肉堡','双层肉饼与切达芝士',32],['脆鸡腿堡','鸡腿排、酸黄瓜与生菜',25],['粗切薯条','带皮粗切，附番茄酱',12]]],
  ['雾岛咖啡','咖啡','☕','#e9dfd3','自家拼配，中度烘焙',4,[
    ['冰美式','双份浓缩，约 350 毫升',16],['燕麦拿铁','浓缩咖啡与燕麦奶',24],['黄油可颂','复烤后打包',13]]],
  ['稻香砂锅粥','粥品','🥣','#f4edd9','砂锅慢熬，搭配家常小菜',4,[
    ['皮蛋瘦肉粥','皮蛋、肉丝与葱花',18],['鲜虾砂锅粥','大虾与姜丝，约两人份',36],['酱萝卜','脆口微甜',5]]],
  ['炭火小串','烧烤','🍢','#fbded4','孜然小串与炭烤蔬菜',5,[
    ['孜然羊肉串','每份四串，微辣',24],['蒜香鸡翅','每份两只',16],['炭烤玉米','整根，刷椒盐',8]]],
  ['浅海饭团','日式简餐','🍙','#dbefee','手作饭团与日式咖喱',4,[
    ['金枪鱼饭团','金枪鱼沙拉与海苔',12],['日式咖喱鸡饭','胡萝卜、土豆与鸡肉',29],['海带味噌汤','味噌、豆腐与海带',7]]],
  ['青叶沙拉','轻食','🥗','#e4efd9','谷物碗、沙拉和清爽饮品',4,[
    ['香草鸡胸沙拉','鸡胸、混合生菜、柠檬油醋',29],['牛油果杂粮碗','糙米、玉米与牛油果',35],['青柠气泡水','无额外加糖',10]]],
  ['有一块蛋糕','甜点','🍰','#f8e1eb','当日切片蛋糕与冷藏甜品',5,[
    ['草莓奶油切块','草莓夹层与淡奶油',27],['巴斯克芝士蛋糕','焦香表层，单人份',25],['焦糖布丁','冷藏杯装',14]]],
  ['红汤小锅','麻辣烫','🍲','#ffe1d3','分装汤底与配菜，到手拌匀',4,[
    ['红汤肥牛锅','肥牛、粉丝与时蔬，微辣',32],['番茄菌菇锅','菌菇、豆腐和青菜',27],['手工宽粉','单份加菜',6]]]
].map(([name,category,icon,tint,description,distanceBand,menu],index)=>{
  const distance=Number((0.4+(distanceBand-3)*0.8+(index%4)*0.2).toFixed(1));
  return {name,category,icon,tint,description,menu,distance,fee:distance<1?0:distance<2?1:2,minutes:distance<1?3:distance<2?4:5};
});

const delivery={view:'list',shop:0,carts:{},recipient:null,payment:'self',orderId:null,query:'',loadingShops:false,shopNote:''};
const deliveryStatuses={paid:'已支付',delivering:'配送中',completed:'已送达',pending:'待角色代付',declined:'代付已拒绝'};
const deliveryOrder=id=>state.deliveryOrders?.[id];
const deliveryOrders=()=>Object.values(state.deliveryOrders||{}).reverse();
const deliveryMoney=amount=>'¥'+amount.toFixed(2);
const deliveryStore=index=>deliveryShops[index]||(state.generatedDeliveryShops||[])[index-deliveryShops.length];
const deliveryName=index=>state.deliveryNames?.[index]||deliveryStore(index)?.name||'外卖';
const deliveryItems=items=>items.map(item=>item.name+' × '+item.quantity).join('、');
const failedArrivals=new WeakSet();
const requiresArrivalConfirmation=(order,at)=>at<=openedAt||failedArrivals.has(order);
const pastMeal=order=>order.status==='delivering'&&requiresArrivalConfirmation(order,order.deliverAt);
const arrivalButton=(app,order)=>'<button type="button" class="soft" data-'+app+'="confirm-arrival" data-order-id="'+esc(order.id)+'">'+
  (systemLocale()==='en'?'Confirm delivery':'确认送达')+'</button>';
const deliveryCountdown=order=>order.status!=='delivering'?'':pastMeal(order)?arrivalButton('delivery',order):
  '<small data-delivery-until="'+order.deliverAt+'"></small>';
const deliveryReview=order=>order.review
  ? '<div class="takeout-review"><b>'+esc(name(state.roles.find(char=>char.id===order.roleId)||{name:order.recipient}))+' 的点评</b><p>'+esc(order.review)+'</p></div>' : '';
function startDelivery(order){
  order.status='delivering';
  order.deliverAt=Date.now()+(order.minutes||4)*60_000;
}
function deliveryTaste(char){
  const split=value=>(value||'').split(/[、,，;；\n]+/).map(word=>word.trim()).filter(Boolean);
  const profile=[char.bs,char.personality,char.prompt].filter(Boolean).join('。');
  const likes=split(char.foodLikes), dislikes=split(char.foodDislikes);
  const positive=/(?:喜欢吃|喜欢喝|喜欢|爱吃|爱喝|偏爱|钟爱)/;
  const negative=/(?:不喜欢|不爱吃|不爱喝|不吃|吃不了|讨厌|忌口)/;
  const foodTerms=['香菜','葱','蒜','姜','牛肉','羊肉','鸡肉','肥牛','鸡腿','鸡胸','鸡翅','鲜虾','鱼','豆腐','蘑菇','菌菇','青菜','蔬菜','番茄','酸黄瓜','米饭','面条','面食','拌面','小笼包','烧烤','咖喱','沙拉','咖啡','甜点','蛋糕','奶茶','乌龙','清淡','甜','酸','辣','油腻','香菇','珍珠','牛奶','花生'];
  for(const clause of profile.split(/[。！？!?；;，,\n]|但是|但|不过/)){
    const dislikesFood=negative.test(clause);
    const marker=clause.match(dislikesFood?negative:positive);
    if(!marker)continue;
    const target=clause.slice(marker.index+marker[0].length);
    (dislikesFood?dislikes:likes).push(...foodTerms.filter(term=>target.includes(term)));
  }
  return {likes,dislikes,profile};
}
function makeDeliveryReview(order,char){
  if(!char||char.foodReview==='silent')return '';
  const {likes,dislikes,profile}=deliveryTaste(char);
  if(/(?:从不|不愿|不爱|不喜欢|不会)(?:评价|点评)(?:食物|外卖|吃的|菜品)?/.test(profile))return '';
  const matches=(terms,text)=>terms.some(term=>term==='辣'
    ? /麻辣|香辣|微辣|辣椒|重辣/.test(text)&&!/不辣|无辣/.test(text)
    : (term==='甜'?/甜点|甜品|蛋糕|布丁|黑糖/.test(text):text.includes(term)));
  const dishes=order.items.map(item=>{
    const catalog=deliveryShops.find(shop=>shop.menu.some(([title])=>title===item.name));
    const description=item.description||catalog?.menu.find(([title])=>title===item.name)?.[1]||'';
    const text=[item.name,description,item.category||catalog?.category||''].join(' ');
    return {name:item.name,liked:matches(likes,text),disliked:matches(dislikes,text)};
  });
  const disliked=dishes.find(dish=>dish.disliked);
  const liked=dishes.find(dish=>dish.liked&&!dish.disliked);
  const dish=(disliked||liked||dishes[0])?.name;
  if(!dish)return '';
  const seed=[...String(order.id)].reduce((n,c)=>(Math.imul(n,31)+c.codePointAt(0))>>>0,0);
  const personality=char.personality||profile;
  const quiet=/寡言|话少|沉默|慢热|内向|不善言辞|惜字如金/.test(personality);
  if(!liked&&!disliked&&seed%(quiet?3:6)===0)return '';
  const style=/俏皮|幽默|活泼|开朗|爱开玩笑/.test(personality)?'playful':
    /直率|毒舌|嘴硬|傲娇|冷淡|冷静|寡言|话少|惜字如金/.test(personality)?'direct':'gentle';
  const tone={
    playful:{
      dislike:[dish+' is officially off my list.', 'Verdict? '+dish+' and I didn’t hit it off.'],
      like:['I could eat '+dish+' all over again!', 'Adding '+dish+' to my favorites right now!'],
      neutral:['I tried '+dish+' first. My turn to pick next time?', 'First bite goes to '+dish+'!']
    },
    direct:{
      dislike:[dish+' isn’t for me. Let’s try something else.', 'I tried '+dish+'. Once was enough.'],
      like:[dish+' was good. I’d order it again.', 'Good pick. I liked '+dish+'.'],
      neutral:['I’ve tried '+dish+'.', 'I started with '+dish+'. It was fine.']
    },
    gentle:{
      dislike:['I tried '+dish+', but it wasn’t quite my thing.', 'I had a little '+dish+'. Maybe we can pick something else together next time.'],
      like:['I loved '+dish+'. I’ll remember this place.', 'I really liked '+dish+'. Let’s try it together sometime.'],
      neutral:['I just had some '+dish+'. That was a comforting meal.', 'I started with '+dish+'. Let’s pick something together next time.']
    }
  };
  const contrast=disliked&&liked?' I did like '+liked.name+', though.':'';
  const options=tone[style][disliked?'dislike':liked?'like':'neutral'].map(text=>text+contrast);
  const previous=deliveryOrders().find(entry=>entry.id!==order.id&&entry.roleId===order.roleId&&entry.review)?.review;
  const review=options[seed%options.length];
  return review===previous?options[(seed+1)%options.length]:review;
}
function completeDeliveries(now=Date.now(),selectedOrder,undoExpedite){
  const due=[];
  const ready=(order,at)=>at<=now&&(selectedOrder?selectedOrder===order:!requiresArrivalConfirmation(order,at));
  for(const order of deliveryOrders()){
    if(order.status==='delivering'&&ready(order,order.deliverAt))due.push({order,at:order.deliverAt,meal:true});
  }
  for(const order of state.shopping?.orders||[]){
    if(needsArrival(order)&&ready(order,order.arrivesAt))due.push({order,at:order.arrivesAt,meal:false});
  }
  // Expediting a self-addressed parcel still persists its new delivery time.
  if(!due.length)return undoExpedite?saveState({onRejected:undoExpedite}):undefined;
  const thread=route.page==='chat'?view.querySelector('#thread'):null;
  const start=state.messages.length;
  for(const entry of due.sort((a,b)=>a.at-b.at)){
    const {order,at,meal}=entry;
    entry.before={...order};
    if(meal){
      order.status='completed';
      if(order.payment!=='character')order.review=makeDeliveryReview(order,state.roles.find(char=>char.id===order.roleId));
    }else{
      order.notifiedAt=now;
      if(!state.roles.some(char=>char.id===order.roleId))continue;
    }
    const notice=meal?{deliveryOrderId:order.id,kind:'deliveryArrived',text:'外卖已送达 · '+order.shop}:
      {shopOrderId:order.id,kind:'shopArrived',text:'购物已送达 · '+order.lines.map(row=>row.title).join('、')};
    state.messages.push({...notice,role:order.roleId,author:order.payment==='character'?'char':'user',createdAt:at});
    if(meal&&order.review)deliveryReply(order,order.review,at);
  }
  const notices=state.messages.slice(start);
  function onRejected(){
    for(const {order,before} of due){
      delete order.review;
      delete order.notifiedAt;
      Object.assign(order,before);
      if(!undoExpedite)failedArrivals.add(order);
    }
    undoExpedite?.();
    const added=new Set(notices);
    state.messages=state.messages.filter(message=>!added.has(message));
    if(!selectedOrder&&(route.page==='chat'||shopActive()||route.appName==='外卖'))render();
  }
  return saveState({onRejected}).then(saved=>{
    if(!saved)return false;
    if(thread?.isConnected){
      const follow=thread.scrollHeight-thread.scrollTop-thread.clientHeight<32;
      for(const message of notices){
        if(message.role!==route.roleId)continue;
        appendChatNotice(thread,message);
      }
      if(follow)thread.scrollTop=thread.scrollHeight;
    }
    const deliveryPage=route.page==='app'&&route.appName==='外卖'&&['orders','result','mine'].includes(delivery.view);
    if(['home','messages'].includes(route.page)||deliveryPage&&due.some(item=>item.meal))render();
    return true;
  });
}
function appendChatNotice(thread,message){
  const pendingLabel=thread.querySelector('[data-chat-pending]');
  (pendingLabel||thread).insertAdjacentHTML(pendingLabel?'beforebegin':'beforeend',cachedPictures(renderBubble(message)));
}
const giftLid='<span class="gift-lid" aria-hidden="true"><i></i></span>';
function itemArt(item,meal){
  const label=String(item.title||item.name||'');
  const art=meal?
    (/饺|笼包|菜包|包子|dumpling|bun\b/i.test(label)?
      '<ellipse cx="36" cy="43" rx="29" ry="16" fill="#bd8755"/><ellipse cx="36" cy="38" rx="29" ry="16" fill="#e4b77e"/><ellipse cx="36" cy="38" rx="24" ry="12" fill="#976543"/><g fill="#fffaf1" stroke="#eacda9" stroke-width="2"><path d="M23 33q10-28 25 0-12 7-25 0Z"/><path d="M12 41q10-23 23 1-12 8-23-1Z"/><path d="M33 44q13-34 27-6-8 9-27 6Z"/></g><path d="m19 31 3 4m2-5 2 4m16-2 2 4m2-5 2 4" stroke="#d5ae83" stroke-width="2"/>':
      /茶|奶|汁|咖啡|豆浆|乌龙|茉莉|拿铁|美式|coffee|tea|juice/i.test(label)?
      '<path stroke="#90745e" stroke-width="5" d="m37 30 7-20"/><path fill="#d99e68" d="M17 24h38l-5 36H22z"/><rect fill="#fffcf2" x="14" y="19" width="44" height="8" rx="4"/><path stroke="#774932" stroke-width="6" stroke-dasharray="1 7" stroke-linecap="round" d="M27 53h18"/>':
      /糕|蛋挞|蛋糕|cake|scone/i.test(label)?
      '<path fill="#edac6b" d="M12 33 47 15l13 18v20H12z"/><path fill="#fffdf8" d="m12 33 35-18 13 18v4H12zm0 9h48v5H12z"/><circle fill="#d86050" cx="41" cy="22" r="7"/>':
      '<ellipse fill="#fffdf1" cx="36" cy="33" rx="24" ry="14"/><path fill="#75a371" d="M13 35q9-30 25 0t19-11v14z"/><circle fill="#efac52" cx="34" cy="28" r="8"/><path fill="#ca6044" d="M9 33h54Q57 59 36 59T9 33"/><path stroke="#f6b99c" stroke-width="3" d="M12 40h48"/>'):
    /毯|围巾|blanket/i.test(label)?
      '<rect fill="#bf927e" x="11" y="34" width="50" height="22" rx="8"/><rect fill="#edcab6" x="11" y="17" width="50" height="23" rx="8"/><path fill="none" stroke="#fff5e8" stroke-width="4" d="M55 27H23q-5 0-5 5t5 5h29M27 18v13m8-13v13M19 49h36"/>':
    /茶具|茶壶|teapot/i.test(label)?
      '<path fill="none" stroke="#819a8e" stroke-width="5" d="M49 28q21-2 6 16l-12 4M16 41 8 26l-5-2"/><path fill="#a5bfb3" d="M21 24h26Q69 54 37 56H27Q2 50 21 24Z"/><rect x="18" y="20" width="32" height="5" rx="2" fill="#789688"/><circle cx="34" cy="17" r="4" fill="#789688"/><path fill="#fff" d="M40 45h25q-1 15-12 15T40 45"/><ellipse cx="52" cy="45" rx="12" ry="3" fill="#c4995c"/>':
    /杯|mug|cup/i.test(label)?
      '<path fill="none" stroke="#b28964" stroke-width="6" d="M44 26h8a10 10 0 0 1 0 20H42"/><path fill="#e4bd90" d="M13 20h37v24q0 12-12 12H25q-12 0-12-12z"/><ellipse fill="#956348" stroke="#fff9ef" stroke-width="3" cx="31.5" cy="20" rx="18"/>':
    /灯|lamp/i.test(label)?
      '<path d="M36 57 22 34l20-14" stroke="#486463" stroke-width="5" fill="none"/><path d="M35 22q13-20 21 0l5 15-29-7Z" fill="#789d91"/><circle cx="45" cy="36" r="6" fill="#f6c65e"/><rect x="20" y="54" width="33" height="6" rx="3" fill="#51736c"/>':
    /包|袋|bag/i.test(label)?
      '<path d="M25 30V20a11 11 0 0 1 22 0v10" stroke="#aa7852" stroke-width="4" fill="none"/><path fill="#e7c18e" d="M17 24h38l5 35H12Z"/><path d="M25 24v32m22-32v32" stroke="#bc8657" stroke-width="4"/><path fill="#fff0d1" d="M30 36h12v11H30z"/>':
    /花瓶|vase/i.test(label)?
      '<path stroke="#648064" fill="none" stroke-width="2" d="M38 49 30 19m7 17 11-17"/><path fill="#739477" d="M35 37Q19 36 19 24q11 1 16 13m2-5q13-9 19-5-6 10-19 5"/><circle cx="28" cy="17" r="8" fill="#d98f76"/><circle cx="48" cy="16" r="6" fill="#efbd66"/><path fill="#8eb6b5" d="M29 34h14v7Q62 57 40 61h-8Q12 58 29 41Z"/>':
    /明信片|postcard/i.test(label)?
      '<g transform="rotate(-10 36 36)"><rect x="9" y="18" width="54" height="39" rx="3" fill="#fff"/><path fill="#95c4cc" d="M13 22h46v30H13z"/><circle cx="46" cy="30" r="6" fill="#ffcf86"/><path fill="#6d9385" d="m13 47 16-13 14 10 8-6 8 7v7H13z"/></g>':
    /笔|本|书|卡片|pen|book/i.test(label)?
      '<rect fill="#77918b" x="14" y="12" width="37" height="48" rx="5"/><path fill="#fff9ea" d="M20 52h31v5H20zm3-31h20v10H23z"/><path stroke="#d69848" stroke-width="6" d="m59 17-8 31"/><path fill="#815735" d="m48 47 6 2-5 6z"/>':
      '<path fill="none" stroke="#b75c4c" stroke-width="4" d="M36 26C6 18 30-3 36 26c6-29 30-8 0 0Z"/><rect fill="#e1a878" x="14" y="29" width="44" height="30" rx="4"/><rect fill="#edbe95" x="10" y="24" width="52" height="11" rx="3"/><path fill="#b75c4c" d="M32 24h8v35h-8z"/>';
  return '<svg class="item-art" aria-hidden="true" viewBox="0 0 72 72"><rect width="72" height="72" fill="#f7efe4"/><ellipse cx="36" cy="59" rx="25" ry="4" fill="#ebdac8"/>'+art+'</svg>';
}
function itemChatCard(order,meal){
  const rows=meal?order.items:order.lines;
  return '<article class="takeout-chat-card'+(meal?'':' shop-chat-card gift-box')+(order.payment==='character'?'':' mine')+'" data-item-card="'+esc(order.id)+'">'+(meal?'':giftLid)+
    rows.map(item=>{
      const src=pic(item.photo)||pic(item.image)||(!meal&&pic(state.shopping?.images?.[item.id]));
      return '<div class="chat-item"><span class="chat-gift-media">'+(src?'<img src="'+src+'" loading="lazy" alt="">':itemArt(item,meal))+
        '</span><strong data-keep-language>'+esc(meal?item.name:item.title)+'</strong></div>';
    }).join('')+'</article>';
}
function deliveryChatCard(order){
  const id=esc(order.id);
  const actions=order.status==='pending'
    ? '<div class="takeout-chat-actions"><button type="button" data-delivery-decision="paid" data-order-id="'+id+'">同意代付</button><button type="button" data-delivery-decision="declined" data-order-id="'+id+'">拒绝代付</button></div>' : '';
  return itemChatCard(order,true)+actions;
}
function deliveryReply(order,text,createdAt=Date.now()){
  const reply={role:order.roleId,text,author:'char',createdAt};
  state.messages.push(reply);
  return reply;
}
function decideDeliveryOrder(id,status){
  const order=deliveryOrder(id);
  if(!order||order.status!=='pending'||order.roleId!==route.roleId||route.page!=='chat'||!['paid','declined'].includes(status))return;
  if(status==='paid')startDelivery(order);
  else order.status=status;
  deliveryReply(order,status==='paid'?'Sure, I’ll cover this one.':'I can’t cover this one. Could you place a new order and pay for it yourself?');
  save();
  render();
}
function deliveryCart(index=delivery.shop,quantities=delivery.carts[index]||[]){
  const shop=deliveryStore(index);
  const items=shop.menu.map(([name,description,price],index)=>({name,description,price,category:shop.category,quantity:quantities[index]||0})).filter(item=>item.quantity);
  const count=items.reduce((sum,item)=>sum+item.quantity,0);
  const subtotal=items.reduce((sum,item)=>sum+item.price*item.quantity,0);
  return {items,count,subtotal,fee:shop.fee,packing:2,total:subtotal+shop.fee+2,minutes:shop.minutes};
}
function storeSearch(id,value,label,placeholder=label){
  return '<form class="shop-search" id="'+id+'">'+uiIcon('search')+
    '<input type="search" name="query" value="'+esc(value)+'" aria-label="'+esc(label)+'" placeholder="'+esc(placeholder)+'">'+
    '<button type="submit" aria-label="搜索">'+uiIcon('searchSubmit')+'</button></form>';
}
function storeHeader(title,back,refresh='',search=''){
  return '<header class="shop-head"><div class="row"><button type="button" class="back-key" '+back+
    ' aria-label="返回">'+backIcon+'</button><h1 class="shop-title">'+esc(title)+'</h1>'+refresh+'</div>'+search+'</header>';
}
function deliveryHeader(title,action='back',withSearch=false){
  const back=action==='back'?'data-action="back"':'data-delivery="'+action+'"';
  const refresh=withSearch?'<button type="button" class="takeout-refresh" data-delivery="refresh" aria-label="刷新店铺"'+
    (delivery.loadingShops?' aria-busy="true" disabled':'')+'>'+uiIcon('refresh')+'</button>':'';
  return storeHeader(title,back,refresh,withSearch?storeSearch('deliverySearch',delivery.query,'搜索外卖','搜店铺、菜品或品类'):'');
}
function deliveryArt(shop){
  return '<span class="takeout-art" style="--food-tint:'+shop.tint+'" aria-hidden="true">'+shop.icon+'</span>';
}
function deliveryTabs(){
  const current=delivery.view==='result'?'orders':['shop','checkout'].includes(delivery.view)?'list':delivery.view;
  return '<nav class="takeout-tabs" aria-label="外卖导航">'+[['list','逛店','storefront'],['orders','订单','shopReceipt'],['mine','我的','me']].map(([target,label,icon])=>
    '<button type="button" data-delivery="'+target+'"'+(current===target?' aria-current="page"':'')+'>'+uiIcon(icon)+'<span>'+label+'</span></button>').join('')+'</nav>';
}
function deliveryHistory(){
  const rows=deliveryOrders().map(order=>
    '<article class="takeout-panel"><div class="takeout-total"><div><h2>'+esc(order.shop)+'</h2><small>送给 '+esc(order.recipient)+(order.createdAt?' · '+esc(new Date(order.createdAt).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})):'')+'</small></div><span class="takeout-status">'+deliveryStatuses[pastMeal(order)?'completed':order.status]+'</span></div>'+
    '<p>'+esc(deliveryItems(order.items))+'</p><div class="takeout-total"><strong>'+deliveryMoney(order.total)+'</strong>'+deliveryCountdown(order)+'</div>'+deliveryReview(order)+
    '<button type="button" data-delivery="result" data-order-id="'+esc(order.id)+'">查看订单详情</button></article>').join('');
  return deliveryHeader('我的订单','back')+'<div class="takeout-history">'+(rows||'<p class="takeout-panel takeout-empty">暂无订单</p>')+'</div>';
}
function deliveryProfile(){
  const orders=deliveryOrders().filter(order=>order.payment!=='character');
  const paid=orders.filter(order=>['paid','delivering','completed'].includes(order.status));
  const received=paid.filter(order=>order.status==='completed');
  const sum=list=>list.reduce((total,order)=>total+order.total,0);
  const recipients=new Map();
  for(const order of received){
    const entry=recipients.get(order.roleId)||{name:order.recipient,count:0};
    entry.count++;
    recipients.set(order.roleId,entry);
  }
  const ranking=[...recipients.entries()].sort((a,b)=>b[1].count-a[1].count);
  const best=ranking.filter(([,entry])=>entry.count===ranking[0]?.[1].count)
    .map(([id,entry])=>name(state.roles.find(char=>char.id===id)||entry)).join('、');
  const metrics=[
    ['累计消费',deliveryMoney(sum(paid.filter(order=>order.payment==='self')))],
    ['已支付订单总额',deliveryMoney(sum(paid))],
    ['下单次数',orders.length],['已送达',received.length],
    ['最常投喂的 Char',best||'暂无'],['投喂角色数',recipients.size]
  ];
  return deliveryHeader('我的','back')+'<div class="takeout-stats">'+metrics.map(([label,value])=>'<div><small>'+label+'</small><strong>'+esc(value)+'</strong></div>').join('')+'</div>'+
    '<div class="takeout-panel"><h2>投喂记录</h2>'+(ranking.map(([id,entry])=>'<div class="takeout-item"><span>'+esc(name(state.roles.find(char=>char.id===id)||entry))+'</span><b>'+entry.count+' 单</b></div>').join('')||'<p class="muted">订单送达后会计入投喂记录。</p>')+'</div>';
}
function deliveryItem(item){
  return '<div class="takeout-item"><span>'+esc(item.name)+' × '+item.quantity+'</span><b>'+deliveryMoney(item.price*item.quantity)+'</b></div>';
}
function deliveryScreen(){
  const shop=deliveryStore(delivery.shop);
  const shopName=deliveryName(delivery.shop);
  const cart=deliveryCart();
  const cartBar=(amount,label,action,disabled=false,detail='')=>'<div class="takeout-cart takeout-total"><div><strong>'+deliveryMoney(amount)+'</strong><small>'+detail+'</small></div><button type="button" class="takeout-primary" data-delivery="'+action+'" '+(disabled?'disabled':'')+'>'+label+'</button></div>';
  let content;
  if(delivery.view==='list'){
    const base=deliveryShops.map((entry,index)=>[entry,index]);
    const generated=(state.generatedDeliveryShops||[]).map((entry,index)=>[entry,index+base.length]).reverse();
    const shops=[...generated,...base].map(([entry,index])=>'<button type="button" class="takeout-card" data-delivery="shop" data-shop="'+index+'">'+deliveryArt(entry)+'<div><strong>'+esc(deliveryName(index))+'</strong><p class="muted">'+esc(entry.category)+' · '+esc(entry.description)+'</p><small>'+entry.distance+' km · '+entry.minutes+' 分钟 · 配送 '+deliveryMoney(entry.fee)+'</small></div></button>').join('');
    content=deliveryHeader('外卖','back',true)+
      '<p class="takeout-feed-status" role="status">'+esc(delivery.shopNote)+'</p><h2>附近商家</h2><div class="takeout-list">'+shops+'</div><p class="takeout-empty" id="deliveryNoResults" hidden>没有找到匹配的商家</p>';
  }else if(delivery.view==='shop'){
    const menu=shop.menu.map(([title,description,price],index)=>{
      const quantity=delivery.carts[delivery.shop]?.[index]||0;
      const control='<div class="takeout-quantity">'+(quantity?'<button type="button" data-delivery="minus" data-item="'+index+'" aria-label="减少'+esc(title)+'">−</button><span>'+quantity+'</span>':'')+'<button type="button" class="takeout-add" data-delivery="plus" data-item="'+index+'" aria-label="加购'+esc(title)+'">＋</button></div>';
      return '<article class="takeout-product">'+deliveryArt(shop)+'<div><h3>'+esc(title)+'</h3><p class="muted">'+esc(description)+'</p><div class="takeout-product-footer"><span class="takeout-price">'+deliveryMoney(price)+'</span>'+control+'</div></div></article>';
    }).join('');
    content=deliveryHeader(shopName,'list')+'<div class="takeout-hero takeout-shop-hero"><h2>'+esc(shop.category)+'</h2><p>'+esc(shop.description)+'</p><small>'+shop.distance+' km · '+shop.minutes+' 分钟 · 配送 '+deliveryMoney(shop.fee)+' · 打包 '+deliveryMoney(cart.packing)+'</small></div><h2>店铺菜单</h2><div class="takeout-list">'+menu+'</div>'+cartBar(cart.subtotal,'去结算','checkout',!cart.count,cart.count?'已选 '+cart.count+' 件 · 另计配送及打包费':'购物车为空');
  }else if(delivery.view==='checkout'){
    const choices=state.roles.map((char,index)=>'<label class="takeout-choice"><input type="radio" name="deliveryRecipient" value="'+index+'" '+(delivery.recipient===char.id?'checked':'')+'>'+avatar(char)+'<span>'+esc(name(char))+'</span></label>').join('');
    const rows=cart.items.map(deliveryItem).join('');
    content=deliveryHeader('确认订单','shop')+
      '<div class="takeout-panel"><fieldset><legend>送给哪位角色？</legend>'+(choices||'<p class="muted">请先到通讯录创建角色。</p>')+'</fieldset></div>'+
      '<div class="takeout-panel"><fieldset><legend>支付方式</legend><label class="takeout-choice"><input type="radio" name="deliveryPayment" value="self" '+(delivery.payment==='self'?'checked':'')+'>钱包支付</label><label class="takeout-choice"><input type="radio" name="deliveryPayment" value="proxy" '+(delivery.payment==='proxy'?'checked':'')+'>请角色代付</label></fieldset>'+walletPaymentInfo()+'</div>'+
      '<div class="takeout-panel"><h2>'+esc(shopName)+'</h2><small>'+shop.distance+' km · 付款后约 '+cart.minutes+' 分钟送达</small>'+rows+'<div class="takeout-item"><span>打包费</span><span>'+deliveryMoney(cart.packing)+'</span></div><div class="takeout-item"><span>配送费</span><span>'+deliveryMoney(cart.fee)+'</span></div></div>'+
      cartBar(cart.total,'提交订单','order',!cart.count||!state.roles.some(char=>char.id===delivery.recipient),'合计');
  }else if(delivery.view==='orders'){
    content=deliveryHistory();
  }else if(delivery.view==='mine'){
    content=deliveryProfile();
  }else{
    const order=deliveryOrder(delivery.orderId);
    const rows=order.items.map(deliveryItem).join('');
    content=deliveryHeader('订单详情','orders')+'<div class="takeout-hero takeout-order-hero"><h2>'+deliveryStatuses[pastMeal(order)?'completed':order.status]+'</h2><p>'+esc(order.shop)+' · 送给 '+esc(order.recipient)+'</p>'+deliveryCountdown(order)+'</div><div class="takeout-panel">'+rows+'<div class="takeout-item"><span>打包费</span><b>'+deliveryMoney(order.packing)+'</b></div><div class="takeout-item"><span>配送费</span><b>'+deliveryMoney(order.fee)+'</b></div><div class="takeout-item"><span>支付方式</span><b>'+(order.payment==='character'?'角色赠送（模拟）':order.payment==='proxy'?'角色代付':'自己支付')+'</b></div><div class="takeout-item"><span>订单合计</span><b>'+deliveryMoney(order.total)+'</b></div>'+deliveryReview(order)+'</div>';
  }
  return '<section class="delivery"><div class="takeout-body" data-delivery-page="'+delivery.view+'">'+content+'</div>'+deliveryTabs()+'</section>';
}
async function refreshDeliveryShops(){
  if(delivery.loadingShops)return;
  delivery.loadingShops=true;
  delivery.shopNote='';render();
  try{
    const themes=['Home-style meals and stir-fries','Street food','Breakfast and pastries','Noodles','Drinks and desserts','Late-night food and barbecue'];
    const theme=themes[Math.floor(Math.random()*themes.length)];
    const generated=state.generatedDeliveryShops||[];
    const existing=new Set([...deliveryShops,...generated].map(shop=>shop.name));
    const answer=await requestGlobalText('delivery-shops',{
      current:{text:'Generate fictional delivery shops.'},history:[],
      app:{theme,existingNames:JSON.stringify([...existing].slice(-24))}
    },AbortSignal.timeout(35000));
    const raw=JSON.parse(String(answer||'').trim().replace(/^```(?:json)?\s*|\s*```$/gi,''));
    const food=['🍜','🍱','🥟','🥣','🧋','🍰'];
    const shops=phoneList(raw,4,row=>{
      const title=phoneText(row?.name,24),category=phoneText(row?.category,12),description=phoneText(row?.description,100);
      const menu=phoneList(row?.menu,5,item=>{
        const label=phoneText(item?.name,24),detail=phoneText(item?.description,80);
        const price=typeof item?.price==='number'?Math.round(item.price*100)/100:0;
        return label&&detail&&Number.isFinite(price)&&price>0&&price<=500?[label,detail,price]:null;
      });
      if(!title||existing.has(title)||!category||!description||!menu.length)return null;
      existing.add(title);
      const distance=(4+Math.floor(Math.random()*24))/10;
      return {name:title,category,description,menu,distance,icon:food[Math.floor(Math.random()*food.length)],
        tint:'#fff0b7',fee:distance<1?0:distance<2?1:2,minutes:distance<1?3:distance<2?4:5};
    });
    if(!shops.length)throw Error('文字模型没有返回可用的新店铺。');
    if(!await saveState({manualEdit:()=>({generatedDeliveryShops:[...(state.generatedDeliveryShops||[]),...shops]})}))
      throw Error('店铺未保存，请重试。');
    delivery.query='';
  }catch(error){delivery.shopNote=textRequestFailure(error);}
  finally{
    delivery.loadingShops=false;
    if(route.page==='app'&&route.appName==='外卖'&&delivery.view==='list')render();
  }
}
function deliveryAction(button){
  const action=button.dataset.delivery;
  if(action==='confirm-arrival'){
    const order=deliveryOrder(button.dataset.orderId);
    if(order&&pastMeal(order))completeDeliveries(Date.now(),order);
    return;
  }
  if(action==='refresh'){refreshDeliveryShops();return;}
  if(action==='plus'||action==='minus'){
    const index=Number(button.dataset.item);
    const quantities=delivery.carts[delivery.shop]??=[];
    quantities[index]=Math.max(0,(quantities[index]||0)+(action==='plus'?1:-1));
    render();
    const selector='[data-delivery="'+action+'"][data-item="'+index+'"]';
    (view.querySelector(selector)||view.querySelector('[data-delivery="plus"][data-item="'+index+'"]'))?.focus({preventScroll:true});
    return;
  }
  if(action==='order'){
    runWalletTask(placeWalletDelivery);
    return;
  }else{
    if(button.dataset.shop!==undefined)delivery.shop=Number(button.dataset.shop);
    if(action==='result'){
      if(!deliveryOrder(button.dataset.orderId))return;
      delivery.orderId=button.dataset.orderId;
    }
    if(action==='checkout'){
      if(!deliveryCart().count)return;
      delivery.recipient=null;
      delivery.payment='self';
    }
    delivery.view=action;
  }
  render();
  window.scrollTo(0,0);
}
async function placeWalletDelivery(){
  if(route.page!=='app'||route.appName!=='外卖'||delivery.view!=='checkout')return;
  const cart=deliveryCart();
  const recipient=state.roles.find(char=>char.id===delivery.recipient);
  if(!cart.count||!recipient)return;
  const rollback=walletRollback(true);
  const order={
    id:uuid(),shop:deliveryName(delivery.shop),roleId:recipient.id,recipient:name(recipient),
    items:cart.items,packing:cart.packing,fee:cart.fee,total:cart.total,
    payment:delivery.payment,status:'pending',minutes:cart.minutes,createdAt:Date.now()
  };
  if(order.payment==='self'){
    if(!walletDebit(order.id,'takeout',order.shop,Math.round(order.total*100),order.createdAt)){
      rollback();walletPaymentError();return;
    }
    startDelivery(order);
  }
  (state.deliveryOrders??={})[order.id]=order;
  state.messages.push({role:recipient.id,deliveryOrderId:order.id,text:'外卖订单 · '+order.shop,author:order.payment==='character'?'char':'user',createdAt:order.createdAt});
  if(order.status==='delivering')deliveryReply(order,'I saw your order. Thanks for getting me '+order.items[0].name+'!');
  if(!await save()){rollback();return;}
  delivery.orderId=order.id;
  delete delivery.carts[delivery.shop];
  delivery.view='result';
  render();
}
function filterDelivery(query){
  const term=query.trim().toLocaleLowerCase();
  let matches=0;
  for(const card of view.querySelectorAll('[data-delivery="shop"][data-shop]')){
    const index=Number(card.dataset.shop);
    const shop=deliveryStore(index);
    card.hidden=!([deliveryName(index),shop.category,...shop.menu.map(([title])=>title)].some(text=>text.toLocaleLowerCase().includes(term)));
    if(!card.hidden)matches++;
  }
  view.querySelector('#deliveryNoResults').hidden=matches>0;
}
function submitDelivery(e){
  if(e.target.id==='deliverySearch'){
    e.preventDefault();
    delivery.query=e.target.elements.query.value;
    filterDelivery(delivery.query);
    return;
  }
}
function changePayment(e){
  if(e.target.name==='deliveryRecipient'){
    delivery.recipient=state.roles[Number(e.target.value)]?.id;
    view.querySelector('[data-delivery="order"]').disabled=!delivery.recipient;
    return;
  }
  if(e.target.name==='deliveryPayment'){delivery.payment=e.target.value;return;}
}

function openDelivery(){delivery.view='list';}

function readDeliveryScroll(){
  const previousDelivery=view.querySelector('.takeout-body');
  return previousDelivery?.dataset.deliveryPage===delivery.view?previousDelivery.scrollTop:0;
}
function mountDelivery(deliveryScroll){
  if(route.page==='app'&&route.appName==='外卖'){
    if(delivery.view==='list')filterDelivery(delivery.query);
    view.querySelector('.takeout-body').scrollTop=deliveryScroll;
  }
}

  return {readDeliveryScroll,mountDelivery,openDelivery,deliveryShops,delivery,deliveryStatuses,deliveryOrder,deliveryOrders,deliveryMoney,
    deliveryStore,deliveryName,deliveryItems,requiresArrivalConfirmation,arrivalButton,
    startDelivery,completeDeliveries,giftLid,itemArt,itemChatCard,deliveryChatCard,
    decideDeliveryOrder,deliveryCart,storeSearch,storeHeader,deliveryScreen,deliveryAction,
    filterDelivery,submitDelivery,changePayment};
}
