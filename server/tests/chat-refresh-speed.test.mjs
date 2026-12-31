import {probePhone} from '../../tests/phone-fixture.cjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {openAccount,origin} from './web-account-fixture.mjs';

async function fixture(t,emptyShop=false){
  const {page}=await openAccount(t,{roles:[{id:'a',name:'Test',permissions:{}}],user:{name:'User'},
    messages:[],settings:{systemLanguage:'zh-CN'},...(!emptyShop&&{shopping:{recommendations:{},cart:[],orders:[],addresses:{}}})},html=>probePhone(html,String.raw`
      globalThis.fixture={state,save,go,roleList,messageMenu,requestAppImage,dailyFeedback,normalizeSchedule,get shop(){return shop},get delivery(){return orders.delivery},get products(){return shopCatalog},itemArt,shopRecommend:probe.shopRecommend,refreshDeliveryShops:probe.refreshDeliveryShops,renderBubble,archiveModelOutput,textRequestFailure,
        requests:[],active:0,peak:0,settings:0,notes:[],generation:0,
        async image(path,options){
          if(path==='/settings'){this.settings++;return {activeId:'fixture',revision:7};}
          if(path!=='/generate')throw Error('unexpected path');
          this.requests.push(options.body);
          this.peak=Math.max(this.peak,++this.active);
          await new Promise(done=>setTimeout(done,45));
          this.active--;
          const c=globalThis.document.createElement('canvas');c.width=c.height=12;
          c.getContext('2d').fillRect(1,1,10,10);
          return {image:c.toDataURL()};
        }};
      `,{
    'shopping.js':source=>source.replace('const shopCatalog=',`
      const persist=saveState;
      saveState=async options=>{
        const f=globalThis.fixture;
        if(f?.rejectThumbnails&&f.requests.length){
          f.go('购物');
          f.previews=document.querySelectorAll('.shop-product-media img').length;
          return false;
        }
        if(f?.measureSave){
          f.measureSave=false;
          await new Promise(resolve=>setTimeout(resolve,150));
          f.settingsBeforeSave=f.settings;
          f.imagesBeforeSave=f.requests.length;
          if(f.rejectSave)return false;
        }
        return persist(options);
      };
      const shopCatalog=`),
    'model-settings.js':source=>source.replace("const imageAPI=(path,options)=>coreModelRequest('/image'+path,options);",
      'const imageAPI=(path,options)=>globalThis.fixture.image(path,options);'),
    'model-requests.js':source=>source.replace(/async function requestGlobalText\([^)]*\)\{/,`$&
      const f=globalThis.fixture;
      f.notes.push(scene==='delivery-shops'?f.delivery.shopNote:f.shop.note);
      if(scene==='delivery-shops')return JSON.stringify([{name:'食堂'+f.generation,category:'点心',description:'手工',
        menu:[{name:'蒸饺',description:'鲜虾',price:9}]}]);
      if(scene==='shopping-recommendation')return JSON.stringify(Array.from({length:4},(_,i)=>({
        title:'铅笔'+f.generation+'-'+i,description:'蓝色',price:5,category:'stationery'})));
      throw Error('unexpected scene');`)}));
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.waitForFunction(()=>!!globalThis.fixture);
  assert.equal(await page.evaluate(async()=>{
    const {state,save}=fixture;
    state.messages.push({id:crypto.randomUUID(),turnId:crypto.randomUUID(),role:'a',author:'user',text:'想画画',createdAt:1});
    return save();
  }),true);
  return page;
}

test('two refreshes survive reopening both shops, with no explanatory banners',async t=>{
  const page=await fixture(t);
  const notes=await page.evaluate(async()=>{
    const f=fixture;
    for(const n of [1,2]){
      f.generation=n;
      await f.shopRecommend();
      await f.refreshDeliveryShops();
      f.notes.push(f.shop.note,f.delivery.shopNote);
    }
    return f.notes;
  });
  await page.reload({waitUntil:'networkidle'});
  const data=await page.evaluate(()=>[fixture.state.shopping.recommendations.a.map(x=>x.title),
    fixture.state.generatedDeliveryShops.map(s=>s.name)]);
  assert.deepEqual(data[1],['食堂1','食堂2']);
  assert.deepEqual(data[0],[2,1].flatMap(n=>[0,1,2,3].map(i=>'铅笔'+n+'-'+i)));
  assert.deepEqual(notes,Array(8).fill(''));
  const visible=await page.evaluate(()=>{
    fixture.go('购物');
    const products=globalThis.document.querySelector('.shop-grid').textContent;
    fixture.go('外卖');
    const stores=globalThis.document.querySelector('.takeout-list').textContent;
    return [products,stores];
  });
  for(const n of [1,2]){
    assert.ok(visible[0].includes('铅笔'+n+'-0'));
    assert.ok(visible[1].includes('食堂'+n));
  }
});

test('each tab keeps the stores and products added from the other tab',async t=>{
  const page=await fixture(t);
  const other=await page.context().newPage();
  await other.goto(origin,{waitUntil:'networkidle'});
  for(const [n,tab] of [page,other].entries())await tab.evaluate(async n=>{
    fixture.generation=n;
    await fixture.shopRecommend();
    await fixture.refreshDeliveryShops();
  },n);
  await page.reload({waitUntil:'networkidle'});
  assert.deepEqual(await page.evaluate(()=>[fixture.state.generatedDeliveryShops.map(s=>s.name),
    fixture.state.shopping.recommendations.a.map(row=>row.title)]),
    [['食堂0','食堂1'],[1,0].flatMap(n=>[0,1,2,3].map(i=>'铅笔'+n+'-'+i))]);
});

test('a first recommendation cannot clear a cart created on a different page',async t=>{
  const page=await fixture(t,true);
  const other=await page.context().newPage();
  await other.goto(origin,{waitUntil:'networkidle'});
  assert.equal(await page.evaluate(async()=>{
    const row={id:'mug',title:'保温杯',qty:1,cents:6900,selected:true};
    fixture.state.shopping={cart:[row],orders:[],addresses:{},recommendations:{}};
    return fixture.save();
  }),true);
  await other.evaluate(()=>fixture.shopRecommend());
  await page.reload({waitUntil:'networkidle'});
  assert.deepEqual(await page.evaluate(()=>[fixture.state.shopping.cart.map(i=>i.id),
    fixture.state.shopping.recommendations.a.length]),[['mug'],4]);
});

test('a length stop explains the output limit without reporting a connection error',async t=>{
  const page=await fixture(t);
  for(const code of ['provider_output_truncated','upstream_output_truncated']){
    const message=await page.evaluate(code=>fixture.textRequestFailure(Error(code)),code);
    assert.match(message,/输出上限|output limit/i);
    assert.ok(!message.includes(code));
  }
});

test('product image jobs overlap with one revision, one dispatch per item and retained thumbnails',async t=>{
  const page=await fixture(t);
  const result=await page.evaluate(async()=>{
    const f=fixture;
    const c=globalThis.document.createElement('canvas');c.width=c.height=8;
    const png=c.toDataURL('image/webp');
    f.state.shopping.images=Object.fromEntries(Array.from({length:24},(_,i)=>['old-'+i,png]));
    await f.shopRecommend({withImages:true});
    return [f.peak,f.settings,f.requests.map(r=>r.expectedRevision),new Set(f.requests.map(r=>r.attemptId)).size,f.shop.note];
  });
  assert.deepEqual(result,[2,1,[7,7,7,7],4,'']);
  const repeated=await page.evaluate(async()=>{
    const f=fixture;
    const first=f.state.shopping.recommendations.a.map(item=>item.id);
    await f.shopRecommend({withImages:true});
    return [f.requests.length,f.state.shopping.recommendations.a.length,first.every((id,i)=>id===f.state.shopping.recommendations.a[i].id)];
  });
  assert.deepEqual(repeated,[4,4,true]);
  await page.reload({waitUntil:'networkidle'});
  assert.equal(await page.evaluate(()=>Object.keys(fixture.state.shopping.images).length),28);
});

test('shop overlaps settings with persistence, keeps products usable and avoids two catalog rebuilds',async t=>{
  const page=await fixture(t);
  const result=await page.evaluate(async()=>{
    const f=fixture,call=f.image.bind(f);
    f.state.settings.systemLanguage='zh-CN';
    f.go('购物');
    const grid=globalThis.document.querySelector('.shop-grid');
    f.measureSave=true;
    const start=performance.now();
    f.image=async(path,options)=>{
      if(path==='/settings'){
        const settings=await call(path,options);
        await new Promise(resolve=>setTimeout(resolve,150));
        return settings;
      }
      if(!f.firstGrid){
        f.firstGrid=globalThis.document.querySelector('.shop-grid');
        f.canShop=!!f.firstGrid.querySelector('[data-shop="add"]:enabled')&&f.firstGrid.textContent.includes('铅笔0-0');
        f.progress=globalThis.document.querySelector('.shop-note').textContent;
        f.firstMs=Math.round(performance.now()-start);
      }
      return call(path,options);
    };
    const done=f.shopRecommend({withImages:true});
    const retained=grid.isConnected;
    await done;
    return {retained,canShop:f.canShop,ready:f.firstGrid.isConnected,settings:f.settingsBeforeSave,
      early:f.imagesBeforeSave,images:f.requests.length,firstMs:f.firstMs,totalMs:Math.round(performance.now()-start),
      progress:f.progress,finished:globalThis.document.querySelector('.shop-note').textContent};
  });
  t.diagnostic('Mock settings and save each 150 ms, first image dispatch '+result.firstMs+' ms, completed '+result.totalMs+' ms');
  assert.equal(result.settings,1);
  assert.equal(result.early,0);
  assert.equal(result.images,4);
  assert.equal(result.progress,'商品已更新 · 配图处理中 0/4');
  assert.equal(result.finished,'');
  assert.ok(result.canShop&&result.retained&&result.ready);
});

test('a failed product save never starts paid images',async t=>{
  const page=await fixture(t);
  assert.deepEqual(await page.evaluate(async()=>{
    fixture.measureSave=fixture.rejectSave=true;
    await fixture.shopRecommend({withImages:true});
    return [fixture.requests.length,fixture.shop.busy,!!fixture.shop.note];
  }),[0,false,true]);
});

test('shop redraw keeps pending previews and a failed thumbnail save removes them',async t=>{
  const page=await fixture(t);
  assert.deepEqual(await page.evaluate(async()=>{
    fixture.go('购物');
    fixture.rejectThumbnails=true;
    await fixture.shopRecommend({withImages:true});
    return [fixture.previews,globalThis.document.querySelectorAll('.shop-product-media img').length,
      !!fixture.shop.note,globalThis.document.querySelector('.shop-refresh').disabled,fixture.requests.length];
  }),[4,0,true,false,4]);
});

test('partial image failure preserves completed jobs, with no automatic paid retry',async t=>{
  const page=await fixture(t);
  const result=await page.evaluate(async()=>{
    const f=fixture,call=f.image.bind(f);
    let failures=0;
    f.image=async(path,options)=>{
      if(options?.body?.prompt?.includes('铅笔0-2')){
        failures++;
        throw Error('image_timeout');
      }
      return call(path,options);
    };
    await f.shopRecommend({withImages:true});
    return [failures,f.requests.length,f.shop.busy,f.shop.note];
  });
  assert.deepEqual(result,[1,3,false,'1 张配图未生成。']);
  await page.reload({waitUntil:'networkidle'});
  assert.deepEqual(await page.evaluate(()=>[fixture.state.shopping.recommendations.a.length,
    Object.keys(fixture.state.shopping.images).length]),[4,3]);
});

test('chat cards contain just the real item picture and name or a local illustration',async t=>{
  const page=await fixture(t);
  const cards=await page.evaluate(()=>{
    const {state,renderBubble}=fixture;
    const c=globalThis.document.createElement('canvas');c.width=c.height=8;
    const photo=c.toDataURL('image/webp');
    state.shopping.images={p:photo};
    state.shopping.orders=[{id:'gift',recipient:'Example',payment:'character',lines:[{id:'p',title:'杯子',qty:1,cents:800}],arrivesAt:10}];
    state.deliveryOrders={food:{id:'food',payment:'character',shop:'Private',status:'completed',total:12,
      items:[{name:'蒸饺',quantity:1},{name:'豆浆',quantity:1,photo}]}};
    return [{shopOrderId:'gift'},{deliveryOrderId:'food'}].map(ref=>{
      const el=globalThis.document.createElement('div');
      el.innerHTML=renderBubble({...ref,role:'a',author:'char',text:'internal'});
      return [el.textContent,el.querySelectorAll('button,a,small,time').length,el.querySelectorAll('img,svg').length,
        el.querySelector('img')?.getAttribute('src')===photo];
    });
  });
  assert.deepEqual(cards,[['杯子',0,1,true],['蒸饺豆浆',0,2,true]]);
});

test('built-in gifts each have a distinct offline illustration',async t=>{
  const page=await fixture(t);
  assert.deepEqual(await page.evaluate(()=>{
    const f=fixture;
    const products=new Set(f.products.map(item=>f.itemArt(item,false)));
    const meals=new Set(['蒸饺','奶茶','牛肉面'].map(name=>f.itemArt({name},true)));
    return [products.size,f.products.length,meals.size,f.requests.length];
  }),[8,8,3,0]);
});

test('a gift has a lid and bow, a meal stays a plain item card',async t=>{
  const page=await fixture(t);
  const result=await page.evaluate(()=>{
    const f=fixture;
    f.state.shopping.orders=[{id:'box',payment:'character',lines:[{id:'blanket',title:'轻绒披毯'}],arrivesAt:Date.now()+600000}];
    f.state.deliveryOrders={lunch:{id:'lunch',payment:'character',items:[{name:'蒸饺'}]}};
    f.state.messages.push({author:'char',role:'a',shopOrderId:'box',text:'Gift'},
      {author:'char',role:'a',deliveryOrderId:'lunch',text:'Meal'});
    f.go('chat','a');
    const card=globalThis.document.querySelector('#thread .shop-chat-card');
    const lid=card.querySelector('.gift-lid');
    return [card.innerText.trim(),!!lid&&lid.offsetHeight>0,
      !!lid&&globalThis.getComputedStyle(lid,'::before').content!=='none',
      globalThis.document.querySelectorAll('#thread .gift-lid').length,card.scrollWidth<=card.clientWidth];
  });
  assert.deepEqual(result,['轻绒披毯',true,true,1,true]);
});

test('a note write reads back the saved notes without downloading the conversations',async t=>{
  const page=await fixture(t),requests=[];
  page.on('request',r=>{if(r.method()==='GET')requests.push(new URL(r.url()).pathname);});
  assert.equal(await page.evaluate(async()=>{
    fixture.state.notes=[{id:crypto.randomUUID(),title:'Fresh',text:'Sample',createdAt:10}];
    return fixture.save();
  }),true);
  assert.equal(requests.filter(p=>p.endsWith('/messages')).length,0);
  assert.ok(requests.some(p=>p.endsWith('/remaining-apps')));
  await page.reload({waitUntil:'networkidle'});
  assert.equal(await page.evaluate(()=>fixture.state.notes[0].title),'Fresh');
});

test('a confirmed message and model archive do not re-download all conversation pages',async t=>{
  const page=await fixture(t),requests=[];
  page.on('request',r=>{if(r.method()==='GET')requests.push(new URL(r.url()).pathname);});
  assert.equal(await page.evaluate(async()=>{
    const f=fixture;
    await f.archiveModelOutput('private-chat','text',{bubbles:['收到']},crypto.randomUUID(),'a');
    const m=f.state.messages.at(-1);
    f.state.messages.push({role:'a',author:'char',id:crypto.randomUUID(),turnId:m.turnId,attemptId:crypto.randomUUID(),text:'收到',createdAt:2});
    return f.save();
  }),true);
  assert.equal(requests.filter(p=>p.endsWith('/messages')).length,0);
  assert.ok(requests.some(p=>p.endsWith('/message')));
  await page.reload({waitUntil:'networkidle'});
  assert.equal(await page.evaluate(()=>fixture.state.messages.filter(m=>m.text==='收到').length),1);
});

test('contact rows omit private profile prose and chat rows retain previews',async t=>{
  const page=await fixture(t);
  const [contacts,chat]=await page.evaluate(()=>{
    fixture.state.roles[0].relation='Long biography';
    return [fixture.roleList('role'),fixture.roleList('chat')];
  });
  assert.match(contacts,/Test/);
  assert.doesNotMatch(contacts,/Long biography/);
  assert.match(chat,/想画画/);
});

test('favorite gives immediate feedback and reads back social data without the full chat',async t=>{
  const page=await fixture(t),paths=[];
  page.on('request',r=>{if(r.method()==='GET')paths.push(new URL(r.url()).pathname)});
  const social=page.waitForRequest(r=>r.method()==='GET'&&new URL(r.url()).pathname.endsWith('/social'));
  const busy=await page.evaluate(()=>{
    const f=fixture;
    f.go('chat','a');
    f.messageMenu(f.state.messages[0]);
    const button=globalThis.document.querySelector('[data-message=couple]');
    button.click();
    return button.disabled;
  });
  await page.locator('.message-dialog').waitFor({state:'detached'});
  await social;
  assert.deepEqual([busy,paths.some(p=>p.endsWith('/social')),paths.some(p=>p.endsWith('/messages'))],[true,true,false]);
  await page.reload({waitUntil:'networkidle'});
  assert.equal(await page.evaluate(()=>Object.keys(fixture.state.couples.a.keepsakes).length),1);
});

test('chat image takes the current role reference and leaves product requests alone',async t=>{
  const page=await fixture(t);
  const [chat,product]=await page.evaluate(async()=>{
    const f=fixture,c=globalThis.document.createElement('canvas');
    const char=f.state.roles[0];
    char.prompt='Blue scarf';
    char.references=[c.toDataURL()];
    for(const feature of ['private-chat-auto-image','shopping-image'])
      await f.requestAppImage('Garden',undefined,feature,undefined,{role:char.id});
    return f.requests;
  });
  assert.match(chat.reference??'',/^data:image\//);
  assert.match(chat.prompt,/Blue scarf/);
  assert.equal(product.reference,undefined);
  assert.equal(product.prompt,'Garden');
});

test('daily failures distinguish rejected proof and invalid schedule format',async t=>{
  const page=await fixture(t);
  const labels=await page.evaluate(()=>['changed','invalid_schedule','failed'].map(fixture.dailyFeedback));
  assert.equal(new Set(labels).size,3);
});

test('manual schedule accepts blank lines and indentation but requires all eight times',async t=>{
  const page=await fixture(t);
  const lines=['00','05','08','11','14','17','20','23'].map(hour=>hour+':00 Walk');
  const result=await page.evaluate(lines=>[fixture.normalizeSchedule(lines.join('\n\n  ')),
    fixture.normalizeSchedule(lines.slice(1).join('\n'))],lines);
  assert.deepEqual(result,[lines.join('\n'),null]);
});

test('reopened profile sends its stored picture only to the corresponding chat',async t=>{
  const page=await fixture(t);
  assert.equal(await page.evaluate(()=>{
    const char=fixture.state.roles[0],canvas=globalThis.document.createElement('canvas');
    canvas.width=canvas.height=32;
    canvas.getContext('2d').fillRect(0,0,30,30);
    char.references=[canvas.toDataURL()];
    fixture.state.roles.push({id:'b',name:'Other',permissions:{}});
    return fixture.save();
  }),true);
  await page.reload({waitUntil:'networkidle'});
  const result=await page.evaluate(async()=>{
    for(const role of ['a','b'])await fixture.requestAppImage('A garden',undefined,'private-chat-image',undefined,{role});
    return fixture.requests.map(r=>!!r.reference);
  });
  assert.deepEqual(result,[true,false]);
});

test('only the first reference is scaled, and a changed role cancels the image before dispatch',async t=>{
  const page=await fixture(t);
  const result=await page.evaluate(async()=>{
    const f=fixture,char=f.state.roles[0],c=globalThis.document.createElement('canvas');
    c.width=1536;c.height=512;
    c.getContext('2d').fillRect(0,0,1536,512);
    const first=c.toDataURL();
    c.width=64;c.height=64;
    char.references=[first,c.toDataURL()];
    const send=check=>f.requestAppImage('Garden',undefined,'private-chat-auto-image',undefined,{role:'a',check});
    await send();
    const image=new globalThis.Image();
    image.src=f.requests[0].reference;
    await image.decode();
    let checks=0;
    const error=await send(()=>{if(++checks===2)char.references.reverse()}).catch(e=>e.message);
    return [image.naturalWidth,image.naturalHeight,error,f.requests.length];
  });
  assert.deepEqual(result,[768,256,'request_cancelled',1]);
});

test('unfavoriting after reload reads the removed keepsake revision back for a later save',async t=>{
  const page=await fixture(t);
  for(const expected of [1,0,1]){
    await page.evaluate(()=>{
      const f=fixture;
      f.go('chat','a');
      f.messageMenu(f.state.messages[0]);
      globalThis.document.querySelector('[data-message=couple]').click();
    });
    await page.locator('.message-dialog').waitFor({state:'detached',timeout:5000});
    await page.reload({waitUntil:'networkidle'});
    assert.equal(await page.evaluate(()=>Object.keys(fixture.state.couples.a.keepsakes).length),expected);
  }
});

test('a role replacement during image settings lookup cannot substitute another reference',async t=>{
  const page=await fixture(t);
  const result=await page.evaluate(async()=>{
    const f=fixture;
    const req=f.requestAppImage('Garden',undefined,'private-chat-image',undefined,{role:'a'});
    f.state.roles[0]={...f.state.roles[0],references:[globalThis.document.createElement('canvas').toDataURL()]};
    const error=await req.catch(e=>e.message);
    return [typeof error==='string'?error:'sent',f.requests.length];
  });
  assert.deepEqual(result,['request_cancelled',0]);
});

test('A slow favorite dismisses the glass sheet, then draws a heart only after save',async t=>{
  const page=await fixture(t);
  const gate=Promise.withResolvers();
  let writes=0;
  await page.route('**/business/page',async route=>{
    if(route.request().method()==='PUT'){writes++;await gate.promise;}
    await route.fallback();
  });
  await page.evaluate(()=>{
    fixture.go('chat','a');
    fixture.messageMenu(fixture.state.messages[0]);
  });
  const sheet=page.locator('dialog.message-dialog'),heart=page.locator('.message-saved-heart');
  for(const selector of ['.composer','.bubble.mine','dialog.message-dialog']){
    const styles=await page.locator(selector).first().evaluate(el=>{
      const css=globalThis.getComputedStyle(el);
      return [css.backdropFilter,css.backgroundColor,css.boxShadow];
    });
    assert.match(styles[0],/blur\(12px\)/);
    assert.match(styles[1],/^rgba/);
    assert.match(styles[2],/inset/);
  }
  try{
    const status=await sheet.locator('[data-message=couple]').evaluate(el=>{
      el.click();
      return el.closest('dialog').querySelector('.message-status').textContent;
    });
    assert.equal(status,'');
    await sheet.waitFor({state:'detached'});
    await page.evaluate(()=>fixture.go('chat','a'));
    await page.locator('.composer textarea[name=message]').fill('still typing');
    assert.equal(await heart.count(),0);
  }finally{gate.resolve();}
  await heart.waitFor();
  assert.equal(writes,1);
  assert.equal(await heart.evaluate(el=>globalThis.getComputedStyle(el).animationName),'favorite-pop');
  assert.equal(await page.locator('.composer textarea[name=message]').inputValue(),'still typing');
});

test('A rejected favorite keeps the heart off and permits retry with motion disabled',async t=>{
  const page=await fixture(t);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.route('**/business/page',route=>route.request().method()==='PUT'?
    route.fulfill({status:422,json:{code:'invalid'}}):route.fallback());
  await page.evaluate(()=>{
    fixture.go('chat','a');
    fixture.messageMenu(fixture.state.messages[0]);
  });
  await page.locator('[data-message=couple]').click();
  await page.locator('dialog.phone-question[data-phone-question=alert]').waitFor();
  assert.equal(await page.locator('.message-saved-heart').count(),0);
  assert.equal(await page.evaluate(()=>Object.keys(fixture.state.couples.a.keepsakes).length),0);
  await page.locator('dialog.phone-question button').last().click();
  await page.unroute('**/business/page');
  await page.evaluate(()=>fixture.messageMenu(fixture.state.messages[0]));
  await page.locator('[data-message=couple]').click();
  const heart=page.locator('.message-saved-heart');
  await heart.waitFor();
  assert.equal(await heart.evaluate(el=>globalThis.getComputedStyle(el).animationName),'none');
});

test('Saving a staged message keeps the heart on the same bubble after a redraw',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>{
    const m=fixture.state.messages[0];
    m.bubbleParts=['One','Two'];
    m.text=m.bubbleParts.join('\n');
    fixture.go('chat','a');
    fixture.messageMenu(m);
  });
  const button=page.locator('[data-message=couple]');
  await button.click();
  const heart=page.locator('#thread [data-bubble]:has(.message-saved-heart) .bubble-text');
  await heart.waitFor();
  assert.equal(await heart.textContent(),'Two');
  await page.evaluate(()=>fixture.go('chat','a'));
  assert.equal(await heart.textContent(),'Two');
  await page.evaluate(()=>fixture.messageMenu(fixture.state.messages[0]));
  await button.click();
  await heart.waitFor({state:'detached'});
});

test('floating chat panels stay translucent without outlining the sent bubble or input',async t=>{
  const page=await fixture(t);
  const paint=selector=>page.locator(selector).first().evaluate(el=>{
    const css=globalThis.getComputedStyle(el);
    const alpha=color=>color.startsWith('rgba')?Number(color.split(',').at(-1).slice(0,-1)):1;
    return {blur:css.backdropFilter,alpha:alpha(css.backgroundColor),image:css.backgroundImage,
      edge:parseFloat(css.borderWidth)*alpha(css.borderColor),shadow:css.boxShadow};
  });
  const failures=[];
  for(const transparency of [5,28,65]){
    await page.evaluate(value=>{
      fixture.state.settings.transparency=value;
      fixture.go('chat','a');
    },transparency);
    const sent=await paint('.bubble.mine'),input=await paint('#chatForm');
    for(const [control,style] of [['bubble',sent],['composer',input]]){
      if(style.edge>0||style.image!=='none'||/255, 255, 255.*inset/.test(style.shadow))
        failures.push([transparency,control,'outline',style]);
    }
    assert.ok(Math.abs(sent.alpha-(1-transparency/100))<.005);
    await page.locator('[data-menu=chatInsights]').tap();
    for(const [panel,inside] of [['#chatInsights','.insight'],['dialog.message-dialog','.message-actions button']]){
      if(panel.startsWith('dialog')){
        await page.locator('[data-menu=chatInsights]').tap();
        await page.evaluate(()=>fixture.messageMenu(fixture.state.messages[0]));
      }
      await page.locator(panel).waitFor();
      const outer=await paint(panel),inner=await paint(panel+' '+inside);
      const combined=outer.alpha+(1-outer.alpha)*inner.alpha;
      assert.match(outer.blur,/blur\(12px\)/);
      if(outer.alpha>.55||combined>.66)failures.push([transparency,panel,outer.alpha,inner.alpha,combined]);
    }
    await page.locator('[data-message=close]').tap();
    await page.locator('dialog.message-dialog').waitFor({state:'detached'});
  }
  assert.deepEqual(failures,[]);
});

test('chat popups use glass while permanent navigation keeps its original appearance',async t=>{
  const page=await fixture(t);
  const failures=[];
  const navigation=async(selector,blur,alpha)=>{
    const style=await page.locator(selector).first().evaluate(el=>{
      const css=globalThis.getComputedStyle(el);
      return [css.backgroundColor,css.backgroundImage,css.backdropFilter,css.boxShadow];
    });
    if(style[1]!=='none'||!style[2].includes('blur('+blur+'px)')||style[3].includes('inset')||
      (alpha&&style[0]!=='rgba(255, 255, 255, '+alpha+')'))failures.push([selector,...style]);
  };
  const check=async selector=>{
    const panel=page.locator(selector).first();
    await panel.waitFor();
    const styles=await panel.evaluate(el=>{
      const css=globalThis.getComputedStyle(el);
      return [css.backgroundColor,css.backdropFilter];
    });
    if(!/^rgba\(.*?, 0\.[1-6]\d*\)$/.test(styles[0])||!styles[1].includes('blur(12px)'))
      failures.push([selector,...styles]);
  };
  await page.evaluate(()=>{
    fixture.state.settings.transparency=5;
    fixture.state.settings.stickers=[globalThis.document.createElement('canvas').toDataURL()];
    fixture.go('chat','a');
  });
  await page.locator('[data-action=extras]').tap();
  await check('#extras');
  await page.locator('[data-extra="表情包"]').tap();
  await check('.chat-sticker-tray');
  for(const [label,selector] of [['转账','.chat-transfer'],['位置','.chat-virtual-location']]){
    await page.locator('[data-action=extras]').tap();
    await page.locator('[data-extra="'+label+'"]').tap();
    await check(selector);
  }
  await page.evaluate(()=>{void globalThis.SnowPhoneDialogs.confirm('Synthetic confirmation');});
  await check('dialog.phone-question');
  await page.keyboard.press('Escape');
  await page.evaluate(()=>fixture.go('messages'));
  await navigation('.dock',22,.95);
  await page.evaluate(()=>fixture.go('购物'));
  await navigation('.shop-tabs',22,.88);
  await page.locator('.shop-tabs [data-shop=cart]').tap();
  await navigation('.shop-bar',18,.92);
  await page.evaluate(()=>fixture.go('外卖'));
  await navigation('.takeout-tabs',22,.88);
  await page.evaluate(()=>fixture.go('听歌'));
  await navigation('.links.music-glass',19);
  await page.evaluate(()=>fixture.go('chat','a'));
  await page.locator('[data-action=extras]').tap();
  await page.locator('[data-extra="语音通话"]').tap();
  await page.locator('[data-call-settings]').tap();
  await check('.call-settings-panel');
  assert.deepEqual(failures,[]);
});
