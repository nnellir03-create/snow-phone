import {phoneAssets} from './phone-assets.mjs';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import fixture from '../../tests/fixtures/legacy-save.json' with {type:'json'};

const concepts=['散步计划','初雪','热拿铁','湖边长椅','傍晚','车站','围巾','枫叶','旧相册','音乐会','纸飞机'];
const links=[[0,1],[0,2],[0,3],[0,4],[0,5],[0,6],[0,7],[0,8],[1,6],[3,4],[4,8],[5,9]];

async function capture(page,name){
  if(process.env.SNOW_PHONE_SHOTS)await page.screenshot({path:join(process.env.SNOW_PHONE_SHOTS,name+'-check.png'),animations:'disabled'});
}

async function checkMap(page){
  const graph=page.locator('.mem-map svg.mem-graph');
  const nodes=graph.locator('g[data-node][role=button]');
  await page.locator('.mem-map').waitFor();
  assert.equal(await graph.count(),1,'Render an interactive concept map');
  assert.equal(await page.locator('.mem-map').evaluate(el=>globalThis.getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)');
  assert.ok(await nodes.evaluateAll(list=>list.every(el=>globalThis.getComputedStyle(el.querySelector('circle')).fill==='rgb(0, 0, 0)')),
    'Use black centers for both ordinary and anchored concepts');
  assert.equal(await page.locator('.memory-ui .glass,.memory-ui select,.memory-ui [data-mem^="detail:"]').count(),0);
  const view=await page.locator('#view').boundingBox();
  const header=await page.locator('#view .page-heading').boundingBox();
  const bounds=await graph.boundingBox();
  assert.ok(bounds.width>=view.width*0.94&&bounds.height>=(view.y+view.height-header.y-header.height)*0.94,
    'The graph should use the space below the page heading');
  assert.equal(await nodes.count(),concepts.length,'Include distant neighbors and isolated nodes');
  assert.equal(await graph.locator('[data-edge]').count(),links.length);
  assert.doesNotMatch(await page.locator('.memory-ui').innerText(),/相关概念|共现次数|中心概念/);
  const boxes=await nodes.evaluateAll(elements=>elements.map(node=>{
    const circle=node.querySelector('circle').getBoundingClientRect();
    const label=node.querySelector('text');
    return {x:circle.x+circle.width/2,y:circle.y+circle.height/2,r:circle.width/2,
      text:label.textContent,box:label.getBoundingClientRect().toJSON()};
  }));
  assert.deepEqual(boxes.map(b=>b.text).sort(),[...concepts].sort());
  assert.ok(boxes.find(n=>n.text==='散步计划').r>boxes.find(n=>n.text==='傍晚').r);
  for(const [i,a] of boxes.entries()){
    assert.ok(a.r>0&&a.box.width>0);
    for(const b of boxes.slice(i+1)){
      assert.ok(Math.hypot(a.x-b.x,a.y-b.y)>=a.r+b.r,'Overlapping nodes: '+a.text+' / '+b.text);
      assert.ok(a.box.left>=b.box.right||a.box.right<=b.box.left||a.box.top>=b.box.bottom||a.box.bottom<=b.box.top,
        'Overlapping labels: '+a.text+' / '+b.text);
    }
  }
}

async function moving(graph){
  return graph.evaluate(async svg=>{
    const positions=()=>Array.from(svg.querySelectorAll('[data-node]'),g=>g.getAttribute('transform')).join('|');
    const start=positions();
    for(let i=0;i<4;i++)await new Promise(resolve=>globalThis.requestAnimationFrame(resolve));
    return positions()!==start;
  });
}

// Exercise the configured UI with synthetic, role-bound responses. Never use a live account.
async function openCenter(t,{organize=true,labels=concepts}={}){
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,timezoneId:'Asia/Hong_Kong',locale:'zh-CN'});
  page.setDefaultTimeout(7000);
  const errors=[],requests=[];
  page.on('pageerror',error=>errors.push(error.message));
  const seed=structuredClone(fixture);
  seed.settings.systemLanguage='zh-CN';
  await page.addInitScript(data=>globalThis.localStorage.setItem('xiaoshouji-demo-v1',JSON.stringify(data)),seed);
  const file=path=>fileURLToPath(new URL('../../'+path,import.meta.url));
  const client=await readFile(file('ai/core-client.js'),'utf8');
  const origin='http://127.0.0.1:8765';
  const snapshot={
    online:true,pending:1,effective:{read:true,auto:organize},
    settings:{read:true,organize,interval:20,idle:10,count:6,retrieve:true,write:false,budget:1200,review:true,retry:false},
    items:[{id:'first',title:'雪夜散步',text:'约好雪夜去散步',category:2,date:'2024-10-26',anchor:true,autoOrganizedAt:1730000000000},
      {id:'second',title:'旧书店',text:'第一次相遇',category:2,date:'2024-10-20',hidden:true}],
    logs:[
      {type:'recall',time:1730000000000,tokens:6,injected:[{title:'本轮散步计划',text:'约好雪夜去散步'}]},
      {type:'done',time:1729999999000,count:73},
      {type:'review',time:1729999998000,job:'walk',review:[{content:'想在周末散步'}]},
      {type:'review',time:1729999997000,job:'book',review:[{content:'想在周末读书'}]},
      {type:'failed',time:1729999996000,job:'retry-me'},
      {type:'saved',time:1729999995000},
      {type:'recall',time:1729999994000,tokens:12,injected:[{title:'较早的散步计划',text:'上周散步'}]}
    ]
  };
  const letters=[
    {id:'l1',author:'user',writer_name:'小雪',user_name:'小雪',date:'2026-12-14',created:'2026-12-14',
      lock_type:'none',unlock_date:null,locked:false,lock_owner:true,title:'雪中的信',content:'把围巾带上。'},
    {id:'l2',author:'ai',writer_name:'测试角色',user_name:'小雪',date:'2026-12-15',created:'2026-12-15',
      lock_type:'timed',unlock_date:'2099-12-01T00:00:00Z',locked:true,lock_owner:false}
  ];
  await page.route('**/*',route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin!==origin)return route.abort();
    const path=url.pathname;
    if(phoneAssets.has(path))return route.fulfill({path:fileURLToPath(new URL('../../'+phoneAssets.get(path),import.meta.url))});
    if(path==='/')return route.fulfill({path:file('小手机.html')});
    if(['/storage/legacy-store.js','/storage/snapshot.js'].includes(path))return route.fulfill({path:file(path.slice(1))});
    if(path==='/ai/core-client.js')return route.fulfill({contentType:'application/javascript',body:client+'\nSnowPhoneModelClient.memoryEnabled=true;'});
    if(path==='/api/v1/b2/session')return route.fulfill({json:{csrf:'synthetic'}});
    if(path==='/api/v1/business/memory/bind'){
      const {role,channel}=request.postDataJSON();
      if(role!==seed.roles[0].id)errors.push('Unexpected memory owner');
      return route.fulfill({json:{binding:'bound',channel}});
    }
    if(path==='/api/v1/business/memory/action'){
      const {ref,operation}=request.postDataJSON();
      if(ref.binding!=='bound')errors.push('Lost role binding');
      requests.push(operation);
      if(operation.action==='view')return route.fulfill({json:snapshot});
      if(operation.action==='settings'){
        snapshot.settings=operation.value;
        return route.fulfill({json:snapshot});
      }
      if(operation.action==='search')return route.fulfill({json:{items:operation.query==='冬日约定'?[snapshot.items[0]]:[]}});
      if(operation.action==='run'){
        snapshot.pending=0;
        return route.fulfill({json:snapshot});
      }
      if(['approve','reject','retry'].includes(operation.action)){
        const job=snapshot.logs.find(log=>log.job===operation.job);
        if(job?.type!==(operation.action==='retry'?'failed':'review'))errors.push('Wrong job state');
        else job.type=operation.action==='reject'?'rejected':'done';
        return route.fulfill({json:snapshot});
      }
      if(operation.action==='forget'){
        const item=snapshot.items.find(item=>item.id===operation.id);
        if(item)item.hidden=operation.value;
        else errors.push('Unknown memory');
        return route.fulfill({json:snapshot});
      }
      if(operation.action==='network'){
        const nodes=labels.map((label,i)=>({
          id:'tag'+i,label,kind:['mixed','wiki','tag'][i%3],freq:i===0?10:1+i%4,buckets:['first'],anchor:i<2
        }));
        const edges=links.map(([a,b],i)=>({source:nodes[a].id,target:nodes[b].id,weight:1+i%2,kind:'cooccur'}));
        return route.fulfill({json:{nodes,edges,mode:'concept'}});
      }
      if(operation.action==='inbox')return route.fulfill({json:{letters}});
      if(operation.action==='sendLetter'){
        letters.unshift({...letters[0],id:'l3',writer_name:operation.writer,title:operation.title,content:operation.text});
        return route.fulfill({json:{ok:true,id:'l3'}});
      }
      if(operation.action==='letterLock'){
        const letter=letters.find(l=>l.id===operation.id);
        if(letter?.lock_owner)Object.assign(letter,{lock_type:operation.lockType,unlock_date:operation.unlockDate});
        else errors.push('Unexpected lock owner');
        return route.fulfill({json:{ok:true,id:operation.id}});
      }
      if(operation.action==='breath')return route.fulfill({json:{
        threshold:20,total_candidates:1,passed_count:1,results:[{id:'first',normalized:80,
          scores:{topic:30,emotion:20,time:20,importance:10},passed_threshold:true}]
      }});
      errors.push('Unexpected memory operation: '+operation.action);
    }
    return route.abort();
  });
  await page.goto(origin);
  await page.click('#dock [data-go=messages]');
  await page.click('[data-role=synthetic-char]');
  await page.click('[data-menu=chatInsights]');
  await page.click('[data-mem=memory]');
  await page.waitForSelector('.mem-grid [data-mem=library]');
  const perform=async(actionName,click)=>{
    const [response]=await Promise.all([
      page.waitForResponse(response=>response.url().endsWith('/memory/action')&&
        response.request().postDataJSON().operation.action===actionName),
      click()
    ]);
    assert.equal(response.status(),200);
    return response.request().postDataJSON().operation;
  };
  return {page,errors,requests,perform};
}

test('OB memory center has one header settings button and six usable tiles',async t=>{
  const {page,errors,requests}=await openCenter(t);
  await page.emulateMedia({reducedMotion:'reduce'});
  const action=key=>page.locator('[data-mem="'+key+'"]');
  const back=()=>page.click('.page-heading [data-action=back]');
  assert.equal(await action('preferences').count(),1,'Remove the duplicate settings entry from the grid');
  assert.ok(await page.locator('.page-heading [data-mem=preferences]').isVisible());
  const tiles=page.locator('.mem-grid [data-mem]');
  const keys=['library','forgotten','anchors','network','breath','letters'];
  assert.deepEqual(await tiles.evaluateAll(buttons=>buttons.map(button=>button.dataset.mem)),keys);
  assert.match(await page.locator('.mem-person').innerText(),/测试角色[\s\S]*Ombre-Brain · 已连接/);
  assert.equal(await page.locator('.mem-stats > *').count(),3);
  assert.deepEqual(await page.locator('.memory-ui [data-mem]').evaluateAll(nodes=>nodes.map(n=>n.dataset.mem)),
    ['saved',...keys],'Only the character summary and six tiles belong on the home screen');
  assert.doesNotMatch(await page.locator('.memory-ui').innerText(),/记忆日志|记忆搜索|自动读取|自动整理|上次整理|待处理|立即整理/);
  await capture(page,'home');
  const labels=['记忆库','主动遗忘','Anchor','记忆网络','Breath','Letters'];
  for(const [index,label] of labels.entries())assert.ok((await tiles.nth(index).innerText()).includes(label));
  for(const width of [390,320]){
    await page.setViewportSize({width,height:844});
    const boxes=await tiles.evaluateAll(buttons=>buttons.map(button=>{
      const {x,y,width,height}=button.getBoundingClientRect();
      return {x,y,width,height,overflow:button.scrollWidth>button.clientWidth};
    }));
    for(let i=0;i<boxes.length;i+=2){
      const a=boxes[i],b=boxes[i+1];
      assert.ok(a.y===b.y&&a.x+a.width<=b.x&&a.x>=0&&b.x+b.width<=width);
      assert.ok(!a.overflow&&!b.overflow);
      if(i)assert.ok(a.y>=boxes[i-2].y+boxes[i-2].height);
    }
  }
  for(const key of ['preferences',...keys]){
    await action(key).click();
    await page.locator('.mem-home').waitFor({state:'detached'});
    if(key==='preferences')await page.waitForSelector('[data-mem-field=read]');
    if(key==='library')await page.waitForSelector('[data-mem-query]');
    if(key==='library'||key==='anchors')await page.getByText('雪夜散步',{exact:true}).first().waitFor();
    if(key==='forgotten')await page.getByText('旧书店',{exact:true}).first().waitFor();
    if(key==='network'){
      await checkMap(page);
      await capture(page,'network-320');
      const map=page.locator('.mem-map svg.mem-graph');
      assert.equal(await moving(map),false);
      const selected=map.locator('[data-node][aria-pressed=true]');
      const detail=action('detail:first');
      assert.equal(await selected.count(),0);
      await map.evaluate(el=>el.style.setProperty('--accent','#2255f1'));
      for(const text of ['初雪','散步计划']){
        await map.locator('[data-node]').filter({hasText:text}).locator('circle').first().click();
        assert.equal(await selected.count(),1);
        assert.equal(await selected.locator('text').textContent(),text);
        assert.equal(await selected.locator('circle').first().evaluate(el=>globalThis.getComputedStyle(el).fill),'rgb(0, 0, 0)');
        assert.equal(await selected.locator('.orbit').evaluate(el=>globalThis.getComputedStyle(el).stroke),'rgb(34, 85, 241)');
        assert.equal(await page.locator('.mem-matches').evaluate(el=>globalThis.getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)');
        assert.match(await detail.innerText(),/雪夜散步/);
        assert.doesNotMatch(await detail.innerText(),/约好雪夜去散步/);
      }
      await selected.locator('circle').first().click();
      assert.equal(await selected.count(),0);
      assert.equal(await detail.count(),0);
      await map.evaluate(el=>el.style.removeProperty('--accent'));
      await map.locator('[data-node]').filter({hasText:'初雪'}).locator('circle').first().click();
      await capture(page,'network-selected');
      await detail.click();
      await page.getByText('约好雪夜去散步',{exact:true}).waitFor();
      await back();
      await map.locator('[data-node]').filter({hasText:'傍晚'}).locator('circle').first().click();
      assert.equal(await selected.locator('text').textContent(),'傍晚');
    }
    if(key==='letters')await page.getByText('雪中的信').first().waitFor();
    if(['anchors','forgotten','letters'].includes(key))await capture(page,key);
    await back();
    await action('library').waitFor();
  }
  assert.ok(requests.some(op=>op.action==='network'));
  assert.ok(requests.some(op=>op.action==='inbox'));
  assert.deepEqual(errors,[]);
});

test('OB concept graph animates and supports dragging, panning, zooming and fitting',async t=>{
  const {page,errors}=await openCenter(t);
  const graph=page.locator('.mem-map svg.mem-graph');
  const viewport=graph.locator('[data-viewport]');
  const matrix=()=>viewport.evaluate(layer=>{
    const {a,e,f}=layer.getCTM();
    return {scale:a,x:e,y:f};
  });
  const command=name=>page.click('[data-graph-action="'+name+'"]');
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.click('[data-mem=network]');
  await graph.locator('[data-node]').first().waitFor();
  assert.ok(await moving(graph),'The graph should move between animation frames');
  await page.click('.page-heading [data-action=back]');
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.click('[data-mem=network]');
  await checkMap(page);
  await capture(page,'network');
  const base=await matrix();
  const drag=async(x,y,dx,dy)=>{
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+dx,y+dy,{steps:5});
    await page.mouse.up();
  };
  const center=graph.locator('[data-node]').filter({hasText:'散步计划'});
  const circle=await center.locator('circle').first().boundingBox();
  const start=await center.getAttribute('transform');
  await drag(circle.x+circle.width/2,circle.y+circle.height/2,22,19);
  assert.notEqual(await center.getAttribute('transform'),start);
  assert.equal(await center.getAttribute('aria-pressed'),'false');
  const bounds=await graph.boundingBox();
  await drag(bounds.x+12,bounds.y+12,26,20);
  const panned=await matrix();
  assert.notEqual(panned.x,base.x);
  assert.notEqual(panned.y,base.y);
  await command('fit');
  assert.deepEqual(await matrix(),base);
  await command('in');
  assert.ok((await matrix()).scale>base.scale);
  await command('out');
  assert.ok((await matrix()).scale<=base.scale+0.001);
  await command('fit');
  await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
  await page.mouse.wheel(0,-100);
  await page.waitForFunction(scale=>globalThis.document.querySelector('svg.mem-graph [data-viewport]').getCTM().a>scale,base.scale);
  await command('fit');
  assert.deepEqual(await matrix(),base);
  const touch=await page.context().newCDPSession(page);
  const pinch=(type,radius)=>touch.send('Input.dispatchTouchEvent',{type,touchPoints:radius?[0,1].map(id=>({
    id,x:bounds.x+bounds.width/2+(id?radius:-radius),y:bounds.y+bounds.height/2
  })):[]});
  await pinch('touchStart',34);
  await pinch('touchMove',49);
  await pinch('touchMove',62);
  await pinch('touchEnd',0);
  assert.ok((await matrix()).scale>base.scale,'Spreading fingers should zoom into the map');
  await command('fit');
  const swipe=(type,offset)=>touch.send('Input.dispatchTouchEvent',{type,touchPoints:offset==null?[]:[{
    id:0,x:bounds.x+32+offset,y:bounds.y+132
  }]});
  await swipe('touchStart',0);
  await swipe('touchMove',40);
  await swipe('touchMove',90);
  await swipe('touchEnd');
  assert.ok(await graph.isVisible(),'Panning right should not trigger the global back gesture');
  assert.ok((await matrix()).x>base.x);
  await touch.detach();
  assert.deepEqual(errors,[]);
});

test('OB map keeps less frequent concepts reachable beyond the overview',async t=>{
  const long='雨后再去旧书店 <午后> & 信封';
  const labels=[...concepts,...Array.from({length:25},(_,i)=>'记忆'+i),long];
  const {page,errors}=await openCenter(t,{labels});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.click('[data-mem=network]');
  const nodes=page.locator('.mem-map [data-node]');
  await nodes.first().waitFor();
  assert.equal(await nodes.count(),30);
  assert.equal(await page.getByRole('button',{name:long}).count(),0);
  await page.getByRole('combobox',{name:'定位概念'}).selectOption({label:long});
  const focus=page.getByRole('button',{name:long});
  assert.equal(await focus.getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('.mem-matches strong').innerText(),long);
  await focus.press('Enter');
  assert.equal(await page.locator('.mem-matches strong').count(),0);
  assert.deepEqual(errors,[]);
});

test('OB map keeps focus, the viewport and node positions when the same thirty concepts remain visible',async t=>{
  const labels=Array.from({length:500},(_,i)=>'Concept '+i);
  const {page,errors,requests}=await openCenter(t,{labels});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.click('[data-mem=network]');
  const graph=page.locator('.mem-map svg.mem-graph');
  const selected=graph.locator('[data-node="11"]');
  await selected.waitFor();
  const initialNode=await selected.elementHandle();
  const positions=()=>graph.locator('[data-node]').evaluateAll(list=>list.map(n=>n.getAttribute('transform')));
  const overview=await positions();
  assert.equal(overview.length,30);
  await page.click('[data-graph-action=in]');
  await selected.press('Enter');
  assert.equal(await selected.getAttribute('aria-pressed'),'true');
  assert.equal(await selected.evaluate(el=>el===globalThis.document.activeElement),true);
  assert.deepEqual(await positions(),overview);
  await page.keyboard.press('Escape');
  assert.equal(await selected.getAttribute('aria-pressed'),'false');
  assert.equal(await graph.locator('[data-viewport]').evaluate(el=>el.getCTM().a),1.25);
  const picker=page.locator('.mem-locate select');
  const hub=graph.locator('[data-node="0"]');
  await hub.press('Enter');
  assert.equal(await graph.locator('[data-edge].lit').count(),8);
  assert.equal(await hub.evaluate(el=>el===globalThis.document.activeElement),true);
  await picker.selectOption('496');
  assert.equal(await graph.locator('[data-node="496"]').getAttribute('aria-pressed'),'true');
  await page.click('[data-graph-action=fit]');
  assert.deepEqual(await positions(),overview);
  assert.ok(await initialNode.evaluate(el=>el.isConnected),'Fit should reuse the original overview');
  assert.equal(requests.filter(op=>op.action==='network').length,1);
  const svg=await graph.elementHandle();
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.click('.page-heading [data-action=back]');
  await graph.waitFor({state:'detached'});
  assert.equal(await moving(svg),false);
  assert.deepEqual(errors,[]);
});

test('OB map uses only authorized titles from its own response when supplied',async t=>{
  const {page,errors}=await openCenter(t);
  await page.route('**/business/memory/action',route=>{
    if(route.request().postDataJSON().operation.action!=='network')return route.fallback();
    return route.fulfill({json:{
      nodes:[{id:'c',label:'Synthetic',freq:1,buckets:['first','outside']}],edges:[],
      items:[{id:'first',title:'Current title'},{id:'another',title:'Different concept'}]
    }});
  });
  await page.click('[data-mem=network]');
  await page.locator('.mem-map [data-node]').press('Enter');
  const rows=page.locator('.mem-matches [data-mem]');
  assert.deepEqual(await rows.allTextContents(),['Current title›']);
  assert.equal(await rows.getAttribute('data-mem'),'detail:first');
  assert.deepEqual(errors,[]);
});

test('OB library and details mark only automatic entries with the local organization time',async t=>{
  const {page,errors}=await openCenter(t);
  await page.click('[data-mem=library]');
  const automatic=page.locator('[data-mem="detail:first"]');
  const manual=page.locator('[data-mem="detail:second"]');
  const check=async locator=>{
    const text=await locator.innerText();
    assert.match(text,/角色自动整理/);
    assert.match(text,/11:33/,'Expected Hong Kong local time for the actual job, not the original memory date');
  };
  await check(automatic);
  assert.doesNotMatch(await manual.innerText(),/角色自动整理/);
  await capture(page,'library');
  await page.click('[data-mem=filters]');
  const filter=page.locator('[data-mem="mode:4"]');
  assert.equal(await filter.innerText(),'角色自动整理');
  await filter.click();
  assert.equal(await page.locator('[data-mem-results] [data-mem^="detail:"]').count(),1);
  await check(automatic);
  assert.equal(await manual.count(),0);
  const network=page.locator('.page-heading [data-mem=network]');
  assert.ok(await network.isVisible(),'Open the concept map from the library header');
  await network.click();
  await page.locator('.mem-map svg.mem-graph [data-node]').first().waitFor();
  await page.click('.page-heading [data-action=back]');
  assert.equal(await filter.getAttribute('aria-pressed'),'true');
  await check(automatic);
  assert.equal(await manual.count(),0);
  await page.click('[data-mem="mode:0"]');
  assert.ok(await manual.isVisible());
  await automatic.click();
  await check(page.locator('.memory-ui'));
  await page.click('.page-heading [data-action=back]');
  await manual.click();
  assert.doesNotMatch(await page.locator('.memory-ui').innerText(),/角色自动整理/);
  assert.deepEqual(errors,[]);
});

test('OB enabling automatic organization saves direct writes without granting background access',async t=>{
  const {page,errors,requests,perform}=await openCenter(t,{organize:false});
  const changes=[];
  page.on('request',request=>{
    const path=new URL(request.url()).pathname;
    if(path.startsWith('/api/')&&request.method()!=='GET')changes.push(path);
  });
  await page.click('[data-mem=preferences]');
  const toggle=page.locator('[data-mem-field=organize]');
  assert.equal(await toggle.isChecked(),false);
  await toggle.check();
  const saved=await perform('settings',()=>page.click('[data-mem=apply]'));
  await page.waitForSelector('[data-mem=library]');
  assert.deepEqual(saved.value,{read:true,organize:true,interval:20,idle:10,count:6,
    retrieve:true,write:true,budget:1200,review:false,retry:false});
  assert.deepEqual(changes,['/api/v1/business/memory/action']);
  assert.deepEqual(requests.filter(op=>op.action!=='view'),[saved]);
  await page.click('[data-mem=preferences]');
  await page.click('[data-mem=organizer]');
  assert.equal(await page.locator('[data-mem=run]').isDisabled(),true);
  assert.deepEqual(errors,[]);
});

test('OB search lives in the library and settings keep review actions without a journal',async t=>{
  const {page,perform,errors}=await openCenter(t);
  const action=key=>page.click('[data-mem="'+key+'"]');
  const back=()=>page.click('.page-heading [data-action=back]');
  await action('library');
  const search=await perform('search',()=>page.locator('[data-mem-query]').fill('冬日约定'));
  assert.deepEqual(search,{action:'search',query:'冬日约定'});
  await page.locator('[data-mem-results]').getByText('雪夜散步',{exact:true}).waitFor();
  await back();
  await action('preferences');
  await action('organizer');
  await page.waitForSelector('[data-mem="turn:0"]');
  assert.equal(await page.locator('.page-heading h1').innerText(),'记忆整理');
  assert.equal(await page.locator('[data-mem^="turn:"]').count(),1);
  assert.equal(await page.locator('[data-mem=journal],[data-mem^="filter:"]').count(),0);
  assert.doesNotMatch(await page.locator('.memory-ui').innerText(),/记忆日志|已保存长期记忆|已处理消息/);
  await action('turn:0');
  await page.getByText('本轮散步计划').waitFor();
  assert.equal(await page.getByText('较早的散步计划').count(),0);
  await back();
  for(const [name,job,content] of [['approve','walk','想在周末散步'],['reject','book','想在周末读书'],['retry','retry-me']]){
    const button=page.locator('[data-mem^="'+name+':"]').first();
    if(content)await page.getByText(content).waitFor();
    assert.deepEqual(await perform(name,()=>button.click()),{action:name,job});
    if(content)await page.getByText(content).waitFor({state:'detached'});
    else await button.waitFor({state:'detached'});
  }
  assert.deepEqual(await perform('run',()=>action('run')),{action:'run'});
  await page.getByText('当前没有可整理的新消息。',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
});

test('OB memory tools restore without archiving, simulate recall and read back a newly sent letter',async t=>{
  const {page,requests,errors,perform}=await openCenter(t);
  const action=key=>page.click('[data-mem="'+key+'"]');
  const back=()=>page.click('.page-heading [data-action=back]');
  const field=key=>page.locator('[data-ob="'+key+'"]');
  await action('forgotten');
  await action('detail:second');
  const forget=page.locator('[data-mem-field=forget]');
  assert.equal(await forget.isChecked(),true);
  assert.deepEqual(await perform('forget',()=>forget.uncheck()),{action:'forget',id:'second',value:false});
  await back();
  await page.getByText('没有已遗忘的记忆').waitFor();
  await back();
  await action('breath');
  await field('query').fill('雪夜');
  await field('valence').press('ArrowRight');
  const simulation=await perform('breath',()=>action('simulate'));
  assert.deepEqual(simulation,{action:'breath',query:'雪夜',valence:0.55,arousal:0.5});
  await page.getByText('雪夜散步',{exact:true}).first().waitFor();
  assert.equal(await page.locator('.mem-meter').getAttribute('value'),'80');
  await capture(page,'breath');
  await back();
  await action('letters');
  await page.getByText('雪中的信').first().waitFor();
  await action('letterDetail:1');
  await page.getByText('信件尚未解锁').waitFor();
  assert.equal(await field('lockType').count(),0);
  await back();
  await action('composeLetter');
  await field('writer').fill('小雪');
  await field('title').fill('第二封信');
  await field('text').fill('明天一起去看雪。');
  await field('lockType').selectOption('timed');
  await field('unlockDate').fill('2020-12-01T15:30');
  await action('sendLetter');
  await page.getByText('请选择未来的解锁时间。').waitFor();
  assert.ok(!requests.some(op=>op.action==='sendLetter'));
  await field('lockType').selectOption('none');
  assert.equal(await field('unlockDate').count(),0);
  await capture(page,'compose');
  assert.equal(await page.getByText('请选择未来的解锁时间。').count(),0,'Switching to unlocked clears the date validation');
  const sent=await perform('sendLetter',()=>action('sendLetter'));
  assert.deepEqual(sent,{action:'sendLetter',writer:'小雪',title:'第二封信',text:'明天一起去看雪。',lockType:'none'});
  await page.getByText('第二封信').first().waitFor();
  await action('letterDetail:0');
  await page.getByText('明天一起去看雪。',{exact:true}).first().waitFor();
  await page.setViewportSize({width:320,height:844});
  await field('lockType').selectOption('timed');
  await field('unlockDate').fill('2099-12-24T18:20');
  await capture(page,'letter-lock');
  const lock=await perform('letterLock',()=>action('letterLock'));
  assert.deepEqual(lock,{action:'letterLock',id:'l3',lockType:'timed',unlockDate:'2099-12-24T10:20:00.000Z'});
  await page.locator('[data-mem="letterDetail:0"]').getByText(/定时解锁/).waitFor();
  await action('letterDetail:0');
  assert.equal(await field('unlockDate').inputValue(),'2099-12-24T18:20');
  await field('lockType').selectOption('none');
  const unlock=await perform('letterLock',()=>action('letterLock'));
  assert.deepEqual(unlock,{action:'letterLock',id:'l3',lockType:'none'});
  await page.locator('[data-mem="letterDetail:0"]').getByText('未上锁',{exact:true}).waitFor();
  assert.equal(requests.filter(op=>op.action==='sendLetter').length,1);
  assert.equal(requests.filter(op=>op.action==='inbox').length,4);
  assert.deepEqual(errors,[]);
});
