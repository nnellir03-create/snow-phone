function createChatGifts({state,systemLocale,systemText,route,esc,pic,cachedPictures,save,itemArt,
    shopDeliveredStage,shopDeliveryStage,render}){
function chatGiftMedia(item,photo){
  const source=pic(photo||state.shopping?.images?.[item.id]);
  return '<span class="chat-gift-media">'+(source?'<img src="'+source+'" alt="" loading="lazy">':itemArt(item,false))+'</span>';
}
function deliveredChatGifts(orders,now=Date.now()){
  const items=new Map();
  for(const order of orders){
    if(!Number.isFinite(order.arrivesAt)||shopDeliveryStage(order,now)!==shopDeliveredStage)continue;
    for(const item of order.lines||[]){
      if(item.id&&item.title&&!items.has(item.id))items.set(item.id,item);
    }
  }
  return [...items.values()];
}
function showChatGifts(container,recipientId){
  const gifts=deliveredChatGifts(state.shopping?.orders||[]);
  if(!gifts.length){
    container.textContent=systemLocale()==='en'?'No delivered items yet.':'暂无已送达商品。';
    return;
  }
  const panel=document.createElement('div');
  panel.className='chat-gifts';
  for(const item of gifts){
    const button=document.createElement('button');
    button.type='button';
    button.innerHTML=cachedPictures(chatGiftMedia(item))+'<span data-keep-language>'+esc(item.title)+'</span>';
    button.addEventListener('click',async()=>{
      if(!panel.isConnected||route.page!=='chat'||route.roleId!==recipientId)return;
      state.messages.push({role:recipientId,author:'user',createdAt:Date.now(),kind:'shopGift',
        gift:{id:item.id,title:item.title},text:systemText('送礼')+' · '+item.title});
      if(!await save()){state.messages.pop();return;}
      render();
    });
    panel.append(button);
  }
  container.append(panel);
}

  return {chatGiftMedia,showChatGifts};
}
