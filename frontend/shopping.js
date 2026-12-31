function createShopping({state,systemLocale,systemText,route,view,esc,pic,role,name,messages,eligibleChatContext,
    save,saveState,walletRollback,runWalletTask,walletDebit,walletPaymentInfo,
    walletPaymentError,requestGlobalText,characterPersona,textRequestFailure,generateAppImage,uiIcon,imageAPI,
    voiceAddressText,requiresArrivalConfirmation,arrivalButton,completeDeliveries,itemArt,
    itemChatCard,storeSearch,storeHeader,render,uuid}){
const shopCatalog=[
  ['reading-light','便携夹式阅读灯','三档暖光，夹在书页上也能稳稳照亮。',3990,'家居'],
  ['tea-set','白瓷旅行茶具','一壶两杯，可收进随附的布袋。',8900,'家居'],
  ['notebook','方格手帐本','平摊装订，适合记录计划和睡前灵感。',2490,'文具'],
  ['mug','燕麦色保温杯','杯口可拆洗，约 400 毫升，通勤携带方便。',6900,'家居'],
  ['blanket','轻绒披毯','柔软轻薄，午休或窝在沙发上都合适。',7900,'家居'],
  ['cards','街角明信片套装','十张插画卡片，可留言或夹在礼物里。',1990,'文具'],
  ['bag','帆布随身袋','内有钥匙隔层，可放下 A4 书册。',3690,'服饰'],
  ['plant','桌面玻璃花瓶','窄口透明瓶，适合插少量鲜花。',3290,'家居']
].map(([id,title,description,cents,category])=>({id,title,description,cents,category}));
const shop={screen:'home',query:'',roleId:'',busy:false,note:'',draft:null,swiped:''};
const shopImageJobs=new Set();
let shopBatch;
const shopCategories=['家居','文具','服饰','数码','美妆','食品','运动','其他'];
const shopModelCategories=['home','stationery','clothing','electronics','beauty','food','sports','other'];
const shopActive=()=>route.page==='app'&&route.appName==='购物';
const shopData=()=>state.shopping??{cart:[],orders:[],addresses:{},recommendations:{}};
const editShop=()=>state.shopping??=shopData();
const shopMoney=cents=>'¥'+(cents/100).toFixed(2);
const shopTotal=rows=>rows.reduce((sum,row)=>sum+row.cents*row.qty,0);
const shopDate=ms=>new Date(ms).toLocaleString(systemLocale(),{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
const shopDeliveryMs=2*60*60*1000;
const shopStages=['准备商品','已发货','已送达'];
const shopDeliveredStage=shopStages.length-1;
function shopDeliveryStage(order,now=Date.now()){
  if(now>=order.arrivesAt)return shopDeliveredStage;
  return now>=order.shippedAt?1:0;
}
function shopRefresh(){
  if(!shopActive())return;
  const before=view.querySelector('.shop-body');
  const scroll=before?.dataset.shopPage===shop.screen?before.scrollTop:0;
  render();
  view.querySelector('.shop-body').scrollTop=scroll;
}
function shopStatus(){
  if(!shopBatch||shopBatch.role!==shopRole()?.id)return shop.note;
  const {completed,total}=shopBatch;
  if(!total)return voiceAddressText('正在更新商品…','Updating products…');
  if(completed===total)return voiceAddressText('商品已更新 · 正在保存配图…','Products updated · Saving images…');
  return voiceAddressText('商品已更新 · 配图处理中 ','Products updated · Processing images ')+completed+'/'+total;
}
function updateShopBusy(){
  if(!shopActive())return;
  const button=view.querySelector('.shop-refresh');
  if(!button||shop.note)return shopRefresh();
  button.disabled=shop.busy;
  if(shop.busy)button.setAttribute('aria-busy','true');
  else button.removeAttribute('aria-busy');
  const note=view.querySelector('.shop-note');
  if(note)note.textContent=shopStatus();
}
function shopRole(){
  return state.roles.find(char=>char.id===shop.roleId)||role()||state.roles[0];
}
function isSelfShopOrder(order){
  if(!order)return false;
  if(order.payment==='character')return false;
  if(order.recipientId)return order.recipientId==='user';
  const char=state.roles.find(entry=>entry.id===order.roleId);
  return ['User',state.user?.nickname,state.user?.name].filter(Boolean).includes(order.recipient)&&
    (!char||name(char)!==order.recipient);
}
function shopProducts(){
  const picks=shopData().recommendations[shopRole()?.id]||[];
  const query=shop.query.toLowerCase().split(/\s+/).filter(Boolean);
  return [...picks,...shopCatalog].filter(item=>query.every(text=>(item.title+' '+item.description).toLowerCase().includes(text)));
}
function shopProductCard(item){
  const open='data-shop="detail" data-product="'+esc(item.id)+'"';
  return '<article class="shop-product"><button type="button" class="shop-product-open shop-product-media" '+open+' aria-label="查看 '+esc(item.title)+'">'+shopPicture(item)+'</button>'+
    '<h3><button type="button" class="shop-product-open" '+open+'>'+esc(item.title)+'</button></h3><p>'+esc(item.description)+'</p>'+
    '<div class="shop-product-foot"><span class="shop-price">'+shopMoney(item.cents)+'</span>'+
    '<button type="button" class="shop-plus" data-shop="add" data-product="'+esc(item.id)+'" aria-label="加购 '+esc(item.title)+'">＋</button></div></article>';
}
function shopPicture(item,image=shopData().images?.[item.id]??shopBatch?.images[item.id]){
  const source=pic(image);
  return source?'<img src="'+source+'" alt="'+esc(item.title)+'" loading="lazy">':itemArt(item,false);
}
function shopOpenProduct(item){
  const data=editShop();
  const previous=(data.history||[]).filter(entry=>entry.id!==item.id);
  data.history=[{...item,viewedAt:Date.now()},...previous].slice(0,50);
  shop.detail=item;
  shop.detailBack=shop.screen;
  shop.screen='detail';
  shop.imageNote='';
  save();
  shopRefresh();
}
function saveShopImages(images){
  return saveState({manualEdit:()=>{
    const data=shopData();
    return {shopping:{...data,images:{...data.images,...images}}};
  }});
}
async function shopGenerateImage(item,{batch=false,expectedRevision}={}){
  if(!item||shopImageJobs.has(item.id))return;
  shopImageJobs.add(item.id);
  if(!batch){shop.imageNote='';shopRefresh();}
  try{
    const thumbnail=await generateAppImage(
      'Create a centered e-commerce photograph of one item on a warm white background in soft natural light. Do not add text, logos, or watermarks. Product: '+item.title+'\nAppearance: '+item.description,
      AbortSignal.timeout(90000),'shopping-image',undefined,{expectedRevision,maxEdge:360}
    );
    if(batch)return thumbnail;
    const persisted=await saveShopImages({[item.id]:thumbnail});
    if(!persisted&&shop.detail?.id===item.id)shop.imageNote='配图未保存。';
    return persisted;
  }catch(error){
    if(!batch&&shop.detail?.id===item.id)shop.imageNote=error.name==='TimeoutError'?'生成配图超时，请重试。':textRequestFailure(error);
    return false;
  }finally{
    shopImageJobs.delete(item.id);
    if(!batch&&(shop.screen==='home'||shop.detail?.id===item.id))shopRefresh();
  }
}
function shopStats(orders,now=new Date()){
  const start=new Date(now.getFullYear(),now.getMonth(),1).getTime();
  const end=new Date(now.getFullYear(),now.getMonth()+1,1).getTime();
  const preferences=new Map();
  let total=0,month=0,quantity=0;
  for(const order of orders){
    const amount=shopTotal(order.lines);
    total+=amount;
    if(order.createdAt>=start&&order.createdAt<end)month+=amount;
    for(const row of order.lines){
      const category=row.category||shopCatalog.find(item=>item.id===row.id)?.category||'其他';
      const current=preferences.get(category)||{category,quantity:0,cents:0};
      current.quantity+=row.qty;
      current.cents+=row.cents*row.qty;
      preferences.set(category,current);
      quantity+=row.qty;
    }
  }
  return {total,month,quantity,preferences:[...preferences.values()].sort((a,b)=>b.quantity-a.quantity||b.cents-a.cents)};
}
function shopProfile(){
  const data=shopData();
  const purchases=data.orders.filter(order=>order.payment!=='character');
  const stats=shopStats(purchases);
  const history=data.history||[];
  return '<div class="shop-orders"><section class="shop-card"><h2>消费统计</h2><div class="shop-stats">'+
    '<div><small>累计消费</small><br><b class="shop-price">'+shopMoney(stats.total)+'</b></div>'+
    '<div><small>本月消费</small><br><b class="shop-price">'+shopMoney(stats.month)+'</b></div>'+
    '<div><small>订单</small><br><b>'+purchases.length+'</b></div></div><button type="button" class="shop-history-open" data-shop="allOrders">查看全部订单</button></section>'+
    '<section class="shop-card"><h2>购买偏好</h2>'+(stats.preferences.map(row=>'<div class="shop-category"><span>'+esc(row.category)+'</span><small>'+
      row.quantity+' 件 · '+shopMoney(row.cents)+'</small><progress aria-label="'+esc(row.category)+'购买件数占比" value="'+row.quantity+'" max="'+stats.quantity+'"></progress></div>').join('')||
      '<small>暂无购买记录。</small>')+'</section>'+
    '<section class="shop-card"><h2>浏览历史</h2>'+(history.map(row=>'<button type="button" class="shop-history-open" data-shop="history" data-product="'+esc(row.id)+'">'+
      '<b>'+esc(row.title)+'</b><br><small>'+esc(shopDate(row.viewedAt))+' · '+shopMoney(row.cents)+'</small></button>').join('')||
      '<small>暂无浏览记录。</small>')+'</section></div>';
}
const needsArrival=order=>order.roleId&&!isSelfShopOrder(order)&&!order.notifiedAt;
function shopLine(row){
  return '<div class="shop-line"><span>'+esc(row.title)+' × '+row.qty+'</span><span>'+shopMoney(row.cents*row.qty)+'</span></div>';
}
function shopOrderHTML(order){
  const stage=shopDeliveryStage(order);
  return '<article class="shop-card" data-shop-order="'+esc(order.id)+'"><div class="shop-line"><h2>'+esc(order.lines[0]?.title||'订单')+'</h2>'+
    '<span class="shop-order-status" data-shop-stage>'+systemText(shopStages[stage])+'</span></div>'+
    '<progress class="shop-order-progress" aria-label="配送进度" value="'+stage+'" max="'+shopDeliveredStage+'"></progress>'+
    '<small data-shop-delivery-time>'+esc(shopOrderDeliveryTime(order,stage))+'</small>'+
    '<div>收件人：'+esc(order.recipient)+'</div>'+
    (order.payment==='character'?'<small>'+voiceAddressText('应用内礼物，不涉及真实扣款或配送。','In-app gift. No real payment or shipment.')+'</small>':'')+
    '<details><summary>商品明细 · '+order.lines.reduce((sum,row)=>sum+row.qty,0)+' 件</summary>'+
    order.lines.map(shopLine).join('')+'</details>'+
    '<div class="shop-line"><b class="shop-price">'+shopMoney(shopTotal(order.lines))+'</b>'+
    (stage<shopDeliveredStage?'<button type="button" class="black-pill-action" data-shop="expedite">'+
      (systemLocale()==='en'?'Deliver now':'加急送达')+'</button>':needsArrival(order)&&requiresArrivalConfirmation(order,order.arrivesAt)?arrivalButton('shop',order):'')+'</div></article>';
}
function shopOrderDeliveryTime(order,stage){
  const zh=systemLocale()!=='en';
  return (zh?'下单 ':'Ordered ')+shopDate(order.createdAt)+' · '+
    (stage===shopDeliveredStage?(zh?'送达 ':'Delivered '):(zh?'预计送达 ':'Expected '))+shopDate(order.arrivesAt);
}
function shopChatCard(order){
  return itemChatCard(order,false);
}
function updateShopOrders(now){
  if(!shopActive()||shop.screen!=='orders')return;
  for(const card of view.querySelectorAll('[data-shop-order]')){
    const order=shopData().orders.find(entry=>entry.id===card.dataset.shopOrder);
    if(!order)continue;
    const stage=shopDeliveryStage(order,now);
    const status=card.querySelector('[data-shop-stage]'),statusText=systemText(shopStages[stage]);
    if(status.textContent!==statusText)status.textContent=statusText;
    card.querySelector('progress').value=stage;
    const time=card.querySelector('[data-shop-delivery-time]'),label=shopOrderDeliveryTime(order,stage);
    if(time.textContent!==label)time.textContent=label;
    if(stage===shopDeliveredStage)card.querySelector('[data-shop="expedite"]')?.remove();
  }
}
function expediteShopOrder(orderId){
  return runWalletTask(async()=>{
    const order=state.shopping?.orders?.find(entry=>entry.id===orderId);
    const now=Date.now();
    if(!order||shopDeliveryStage(order,now)===shopDeliveredStage)return;
    const previous={...order};
    order.shippedAt=Math.min(order.shippedAt||now,now);
    order.arrivesAt=now;
    const rollback=()=>{delete order.shippedAt;Object.assign(order,previous);};
    if(await completeDeliveries(now,order,rollback))shopRefresh();
  });
}
function shopScreen(){
  const {cart,orders}=shopData();
  const selected=cart.filter(row=>row.selected);
  const backAction=shop.screen==='detail'?'detailBack':shop.screen==='checkout'?'cart':shop.screen==='orders'&&shop.orderBack?'profile':'home';
  const atHome=shop.screen==='home';
  const title={home:'购物',cart:'购物车',checkout:'确认订单',orders:'我的订单',profile:'我的',detail:'商品详情'}[shop.screen];
  const refresh=atHome?'<button type="button" class="shop-refresh" data-shop="recommend" aria-label="刷新商品"'+
    (shop.busy?' aria-busy="true" disabled':'')+'>'+uiIcon('refresh')+'</button>':'';
  const header=storeHeader(title,atHome?'data-action="back"':'data-shop="'+backAction+'"',refresh,
    atHome?storeSearch('shopSearch',shop.query,'搜索商品'):'');
  const current=shop.screen==='checkout'?'cart':shop.screen==='detail'?shop.detailBack:shop.screen;
  const count=cart.reduce((sum,row)=>sum+row.qty,0);
  const tabs='<nav class="shop-tabs" aria-label="购物导航">'+[
    ['home','首页','shopHome'],['cart','购物车','shopCart'],['orders','订单','shopReceipt'],['profile','我的','me']
  ].map(([screen,label,icon])=>{
    const cartCount=screen==='cart'&&count>0;
    return '<button type="button" data-shop="'+screen+'"'+(screen===current?' aria-current="page"':'')+
      (cartCount?' aria-label="购物车，'+count+' 件商品"':'')+'><span class="shop-tab-icon">'+uiIcon(icon)+
      (cartCount?'<span class="shop-cart-count" aria-hidden="true">'+(count>99?'99+':count)+'</span>':'')+'</span><span>'+label+'</span></button>';
  }).join('')+'</nav>';
  let content,footer='';
  if(shop.screen==='home'){
    const items=shopProducts();
    content=(shop.query?'<div class="shop-tools"><button type="button" data-shop="clear">清除搜索</button></div>':'')+
      '<p class="shop-note" role="status">'+esc(shopStatus())+'</p>'+
      (items.length?'<div class="shop-grid">'+items.map(shopProductCard).join('')+'</div>':'<p class="shop-empty">没有找到商品。</p>');
  }else if(shop.screen==='cart'){
    content=cart.map(item=>{
      const id=esc(item.id);
      return '<article class="shop-cart-row'+(shop.swiped===item.id?' swiped':'')+'" data-shop-row="'+id+'">'+
        '<button type="button" class="shop-remove" data-shop="remove" data-product="'+id+'">删除</button><div class="shop-cart-item">'+
        '<input type="checkbox" data-shop-select="'+id+'" aria-label="选择 '+esc(item.title)+'" '+(item.selected?'checked':'')+'>'+
        '<div><b>'+esc(item.title)+'</b><br><span class="shop-price">'+shopMoney(item.cents)+'</span></div><div class="shop-qty">'+
        '<button type="button" data-shop="decrease" data-product="'+id+'" aria-label="减少数量" '+(item.qty<=1?'disabled':'')+'>−</button><span>'+item.qty+'</span>'+
        '<button type="button" data-shop="increase" data-product="'+id+'" aria-label="增加数量" '+(item.qty>=99?'disabled':'')+'>＋</button></div></div></article>';
    }).join('')||'<p class="shop-empty">购物车还没有商品。</p>';
    footer='<div class="shop-bar"><label><input type="checkbox" data-shop-select-all '+(cart.length&&selected.length===cart.length?'checked':'')+(cart.length?'':' disabled')+'>全选</label>'+
      '<b class="shop-price shop-amount">'+shopMoney(shopTotal(selected))+'</b><button type="button" class="shop-primary" data-shop="checkout" '+(selected.length?'':'disabled')+'>结账'+(selected.length?'（'+selected.reduce((sum,row)=>sum+row.qty,0)+'）':'')+'</button></div>';
  }else if(shop.screen==='checkout'&&shop.draft){
    const people=[['user',state.user?.nickname||state.user?.name||'User（自己）'],...state.roles.map(char=>['char:'+char.id,name(char)+'（Char）'])];
    content='<form class="shop-checkout" id="shopCheckout"><div class="shop-card"><label>寄给<select name="recipient">'+
      people.map(([id,label])=>'<option value="'+esc(id)+'"'+(id===shop.draft.recipient?' selected':'')+'>'+esc(label)+'</option>').join('')+
      '</select></label></div>'+
      '<div class="shop-card"><h2>订单明细</h2>'+selected.map(shopLine).join('')+
      '<div class="shop-line"><b>合计</b><b class="shop-price">'+shopMoney(shopTotal(selected))+'</b></div>'+walletPaymentInfo()+
      '<small class="muted">'+(systemLocale()==='en'?'Delivery in 2 hours':'预计 2 小时送达')+'</small>'+
      '<button class="shop-primary" '+(selected.length?'':'disabled')+'>提交订单</button></div></form>';
  }else if(shop.screen==='profile'){
    content=shopProfile();
  }else if(shop.screen==='detail'&&shop.detail){
    const item=shop.detail, generating=shopImageJobs.has(item.id);
    content='<article class="shop-card"><div class="shop-detail-image">'+shopPicture(item)+'</div>'+
      '<h2>'+esc(item.title)+'</h2><p>'+esc(item.description)+'</p><span class="shop-price">'+shopMoney(item.cents)+'</span>'+
      '<div class="shop-tools"><button type="button" data-shop="generateImage" '+(generating||shop.busy?'disabled':'')+'>'+
      (generating?'生成中…':shopData().images?.[item.id]?'重新生成配图':'生成配图')+'</button>'+
      '<button type="button" data-shop="add" data-product="'+esc(item.id)+'">加入购物车</button></div>'+
      '<p class="shop-note" role="status">'+esc(shop.imageNote||'')+'</p></article>';
  }else{
    content='<div class="shop-orders">'+(orders.map(shopOrderHTML).join('')||'<p class="shop-empty">还没有订单。</p>')+'</div>';
  }
  return '<section class="shop-app">'+header+'<div class="shop-body" data-shop-page="'+shop.screen+'">'+content+'</div>'+footer+tabs+'</section>';
}
async function shopRecommend({withImages=false}={}){
  if(shop.busy)return;
  const char=shopRole();
  const context=char?messages(char.id).filter(eligibleChatContext).filter(row=>typeof row.text==='string'&&row.text.trim()).slice(-16)
    .map(row=>({speaker:row.author==='user'?'User':'Char',text:row.text.slice(0,500)})):[];
  if(!char)return;
  const existingNames=(shopData().recommendations[char.id]||[]).slice(0,24).map(item=>item.title);
  if(withImages)shopBatch={role:char.id,images:{},completed:0,total:0};
  shop.busy=true;shop.note='';updateShopBusy();
  try{
    const answer=await requestGlobalText('shopping-recommendation',{
      current:{text:'Recommend fictional shopping items.'},history:[],persona:characterPersona(char),
      app:{categories:JSON.stringify(shopModelCategories),conversation:JSON.stringify(context),existingNames:JSON.stringify(existingNames)}
    },AbortSignal.timeout(35000),undefined,{role:char?.id});
    const rows=JSON.parse(String(answer||'').trim().replace(/^```(?:json)?\s*|\s*```$/gi,''));
    const products=Array.isArray(rows)?rows.slice(0,6).flatMap(row=>{
      const title=typeof row?.title==='string'?row.title.trim().slice(0,50):'';
      const description=typeof row?.description==='string'?row.description.trim().slice(0,160):'';
      const cents=typeof row?.price==='number'?Math.round(row.price*100):0;
      const category=shopCategories[shopModelCategories.indexOf(row?.category)]??(shopCategories.includes(row?.category)?row.category:'其他');
      return title&&description&&Number.isSafeInteger(cents)&&cents>0&&cents<=10000000?
        [{id:uuid(),title,description,cents,category}]:[];
    }):[];
    if(!products.length)throw Error('文字模型没有返回可用的商品。');
    const key=item=>JSON.stringify([item.title,item.description,item.cents,item.category]);
    const seen=new Set((shopData().recommendations[char.id]||[]).map(key));
    const fresh=products.filter(item=>{
      const signature=key(item);
      if(seen.has(signature))return false;
      seen.add(signature);
      return true;
    });
    if(!fresh.length)return;
    // Only the read can overlap persistence. Never dispatch a paid image for an unsaved product.
    const imageSettings=withImages?imageAPI('/settings').then(settings=>({settings}),error=>({error})):null;
    if(!await saveState({manualEdit:()=>{
      const data=shopData(),picks=data.recommendations||{};
      return {shopping:{...data,recommendations:{...picks,[char.id]:[...fresh,...(picks[char.id]||[])]}}};
    }}))throw Error('商品未保存，请重试。');
    if(shopBatch)shopBatch.total=fresh.length;
    shop.query='';
    shopRefresh();
    if(imageSettings){
      const result=await imageSettings;
      if('error' in result)throw result.error;
      const {settings}=result;
      if(!settings.activeId)return;
      const pending=fresh.slice(),batch=shopBatch,images=batch.images;
      async function generateNext(){
        while(pending.length&&!globalThis.snowAccount?.signal.aborted){
          const item=pending.shift();
          const thumbnail=await shopGenerateImage(item,{batch:true,expectedRevision:settings.revision});
          batch.completed++;
          if(shopBatch===batch&&shopActive()&&shop.screen==='home')updateShopBusy();
          if(thumbnail){
            images[item.id]=thumbnail;
            if(shopActive()&&shop.screen==='home'){
              const target=view.querySelector('.shop-product-media[data-product="'+CSS.escape(item.id)+'"]');
              if(target)target.innerHTML=shopPicture(item,thumbnail);
            }
          }
        }
      }
      await Promise.all([generateNext(),generateNext()]);
      const count=Object.keys(images).length;
      if(count&&!await saveShopImages(images))throw Error('配图未保存。');
      if(count<fresh.length)shop.note=(fresh.length-count)+' 张配图未生成。';
    }
  }catch(error){shop.note=textRequestFailure(error);}
  finally{shopBatch=undefined;shop.busy=false;updateShopBusy();}
}
function shopAction(button){
  const action=button.dataset.shop;
  if(action==='confirm-arrival'){
    const order=shopData().orders.find(item=>item.id===button.dataset.orderId);
    if(order&&needsArrival(order)&&requiresArrivalConfirmation(order,order.arrivesAt))void completeDeliveries(Date.now(),order)?.then(saved=>{if(saved&&shopActive())shopRefresh();});
    return;
  }
  if(action==='expedite'){
    button.disabled=true;
    expediteShopOrder(button.closest('[data-shop-order]').dataset.shopOrder).finally(()=>{
      if(button.isConnected)button.disabled=false;
    });
    return;
  }
  const data=shopData();
  const item=data.cart.find(row=>row.id===button.dataset.product);
  if(action==='recommend'){void shopRecommend({withImages:true});return;}
  if(action==='generateImage'){shopGenerateImage(shop.detail);return;}
  if(action==='detail'||action==='history'){
    const product=(action==='detail'?shopProducts():data.history||[]).find(row=>row.id===button.dataset.product);
    if(product)shopOpenProduct(product);
    return;
  }
  if(action==='detailBack'){shop.screen=shop.detailBack||'home';}
  else if(action==='allOrders'){shop.orderBack=true;shop.screen='orders';}
  else if(action==='clear'){shop.query='';}
  else if(action==='add'){
    const product=shop.screen==='detail'&&shop.detail?.id===button.dataset.product?shop.detail:
      shopProducts().find(row=>row.id===button.dataset.product);
    if(!product)return;
    if(item)item.qty=Math.min(item.qty+1,99);
    else editShop().cart.push({...product,qty:1,selected:true});
    save();
  }else if(action==='remove'||action==='increase'||action==='decrease'){
    if(!item)return;
    if(action==='remove'){data.cart=data.cart.filter(row=>row!==item);shop.swiped='';}
    else item.qty=Math.max(1,Math.min(99,item.qty+(action==='increase'?1:-1)));
    save();
  }else if(action==='checkout'){
    if(!data.cart.some(row=>row.selected))return;
    shop.draft={recipient:'user'};
    shop.screen='checkout';
  }else if(['home','cart','orders','profile'].includes(action)){
    shop.orderBack=false;
    shop.screen=action;shop.swiped='';
  }
  shopRefresh();
}
async function shopPlaceOrder(form){
  if(!form.isConnected||shop.screen!=='checkout')return;
  const data=shopData(), fields=new FormData(form);
  const recipientId=String(fields.get('recipient'));
  const char=state.roles.find(entry=>'char:'+entry.id===recipientId);
  const lines=data.cart.filter(row=>row.selected).map(({selected,...row})=>row);
  if(!lines.length||(recipientId!=='user'&&!char))return;
  const createdAt=Date.now();
  const rollback=walletRollback(true);
  const id=uuid();
  if(!walletDebit(id,'shopping',lines[0].title,shopTotal(lines),createdAt)){
    rollback();walletPaymentError();return;
  }
  const arrivesAt=createdAt+shopDeliveryMs;
  data.orders.unshift({id,lines,recipientId,roleId:char?.id,
    recipient:char?name(char):(state.user?.nickname||state.user?.name||'User'),
    createdAt,shippedAt:createdAt+shopDeliveryMs/4,arrivesAt});
  data.cart=data.cart.filter(row=>!row.selected);
  if(!await save()){rollback();return;}
  shop.draft=null;
  shop.orderBack=false;
  shop.screen='orders';
  shopRefresh();
}
let shopSwipe;
view.addEventListener('pointerdown',event=>{
  const row=event.target.closest('[data-shop-row]');
  if(!row||event.target.closest('input,button'))return;
  shopSwipe={id:row.dataset.shopRow,pointer:event.pointerId,x:event.clientX,y:event.clientY};
  row.setPointerCapture(event.pointerId);
});
view.addEventListener('pointercancel',event=>{
  if(shopSwipe?.pointer===event.pointerId)shopSwipe=undefined;
});
view.addEventListener('pointerup',event=>{
  if(shopSwipe?.pointer!==event.pointerId)return;
  const {id,x,y}=shopSwipe;
  shopSwipe=undefined;
  const dx=event.clientX-x,dy=event.clientY-y;
  if(Math.abs(dx)<36||Math.abs(dx)<Math.abs(dy)*1.3)return;
  shop.swiped=dx<0?id:'';
  for(const row of view.querySelectorAll('[data-shop-row]'))row.classList.toggle('swiped',row.dataset.shopRow===shop.swiped);
});
view.addEventListener('change',event=>{
  const field=event.target;
  if(field.matches('[data-shop-select],[data-shop-select-all]')){
    for(const item of shopData().cart){
      if(field.hasAttribute('data-shop-select-all')||item.id===field.dataset.shopSelect)item.selected=field.checked;
    }
    save();shopRefresh();
  }else if(field.form?.id==='shopCheckout'&&field.name==='recipient'&&shop.draft){
    shop.draft.recipient=field.value;
  }
});
function submitShop(e){
  if(e.target.id==='shopSearch'){
    e.preventDefault();
    shop.query=e.target.elements.query.value.trim();
    shopRefresh();return;
  }
  if(e.target.id==='shopCheckout'){
    e.preventDefault();
    runWalletTask(()=>shopPlaceOrder(e.target));return;
  }
}

function mountCartSelection(){
  const selectAll=view.querySelector('[data-shop-select-all]');
  if(selectAll)selectAll.indeterminate=!selectAll.checked&&shopData().cart.some(item=>item.selected);
}

  return {mountCartSelection,shopCatalog,shop,shopActive,shopData,shopTotal,shopDate,shopDeliveryMs,shopDeliveredStage,
    shopDeliveryStage,isSelfShopOrder,needsArrival,shopChatCard,updateShopOrders,shopScreen,
    shopAction,submitShop};
}
