import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {AgentBudget} from '../dist/core/agent-resources.js';
import {createCore} from '../dist/core/app.js';
import {mock} from './sdk-provider.mjs';
import {openAccount,origin} from './web-account-fixture.mjs';

// Keep both clocks near real time and all care days in one salary month.
// A fixed date more than 2^31 ms behind Chromium breaks its mocked timers.
const today=new Date();
const now=Date.UTC(today.getUTCFullYear(),today.getUTCMonth()+(today.getUTCDate()>22?1:0),8,4);
const oneDay=86400000;
const date=n=>new Date(now+n*oneDay).toISOString().slice(0,10);
const opened=now-40*oneDay;
const note='A quiet moment for us.';
function visitText(packet){
  const {focus,foundSeed,recentGardenNotes}=JSON.parse(packet.messages.at(-1).content);
  if(recentGardenNotes?.length)return focus==='invitation'?'Come tap a jellyfish with me by the pond.':
    focus==='seed'?'A '+foundSeed+' seed is waiting by the gate.':'The little pond caught the sunrise.';
  return focus==='invitation'?'Shall we tap a glowing jellyfish together?':
    focus==='seed'?'I found a '+foundSeed+' seed for you.':note;
}
// Check resolved colours with the account's global form and sheet rules loaded.
async function checkGardenInk(scope,selectors){
  for(const selector of selectors){
    const [color,background]=await scope.locator(selector).first().evaluate(el=>{
      const css=globalThis.getComputedStyle(el);
      return [css.color,css.backgroundColor];
    });
    assert.ok(['rgb(255, 241, 205)','rgb(255, 247, 233)','rgb(240, 225, 250)'].includes(color),selector+' '+color);
    assert.notEqual(background,'rgb(255, 255, 255)',selector);
  }
}
const select=async(page,key)=>page.locator(key).tap();
const openGarden=async (page,art=true,beforeEnter)=>{
  await page.locator('#dock [data-go=messages]').waitFor();
  const app=page.locator('[data-desktop-app="情侣空间"]');
  for(let i=1;i<=3&&!await app.count();i++)await select(page,'[data-desktop-page="'+i+'"]');
  await app.tap();
  await beforeEnter?.();
  await select(page,'[data-together-tab=plant]');
  if(art)await page.waitForFunction(()=>globalThis.document.querySelector('.dream-garden canvas')?.width>300);
};
async function gardenPage(t,{dream={},legacy,legacyDate,second={enabled:true},desktop='a',respond,provider=false,permission=true}={}){
  t.mock.timers.enable({apis:['Date'],now});
  const packets=[],visits=[],writes=[];
  const {page,authority,failures}=await openAccount(t,{
    user:{name:'User'},roles:['a','b'].map(id=>({id,name:'Synthetic '+id,personality:'Voice '+id,permissions:{0:permission}})),
    settings:{toggle0:true,behavior4:true},messages:[],coupleDesktopRoleId:desktop,togetherRoleId:'a',
    couples:{a:{acceptedAt:opened,garden:legacy??{dream},...(legacyDate&&{date:legacyDate})},b:{acceptedAt:opened,garden:{dream:second}}}
  },undefined,options=>{
    if(provider){
      const {repository}=options;
      const base='https://model.example.test/v1/';
      repository.approve(base,repository.read().revision);
      const id=repository.save({base,protocol:'openai-compatible',label:'local',model:'synthetic',
        key:'fixture-phone-key',parameters:{}},repository.read().revision);
      repository.activate(id,repository.read().revision);
      options.chat.transport=async(url,input)=>{
        if(input.beforeSend&&!input.beforeSend())throw Error('cancelled');
        const packet=JSON.parse(input.body.toString());
        packets.push(packet);
        await respond?.();
        return new Response(mock('openai-compatible',false,false,false,{text:visitText(packet)}),{headers:{'content-type':'application/json'}});
      };
    }
    return createCore(options);
  });
  const {repo}=authority;
  const revision=repo.db.prepare("SELECT revision FROM app_records WHERE domain='remaining-app' AND id='settings'").get()?.revision??0;
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision,value:{systemLanguage:'zh-CN',toggle0:true,behavior4:true}});
  const grants=repo.appGrants(true);
  for(const role of ['a','b'])grants.allow(role,'garden.read');
  const saved=(role='a')=>repo.social.read(role,'garden').couples[0].payload.garden;
  page.on('request',r=>{
    if(r.url().endsWith('/garden-visit'))visits.push(r.postDataJSON());
    if(r.method()==='PUT'&&r.url().endsWith('/business/page'))writes.push(r.postDataJSON());
  });
  const stable=async()=>page.evaluate(id=>globalThis.navigator.locks.request('snow-phone-page-'+id,()=>{}),authority.generation);
  const action=async key=>{
    const committed=page.waitForResponse(r=>r.url().endsWith('/business/page')&&r.request().method()==='PUT');
    await select(page,key);
    assert.equal((await committed).status(),200);
    await stable();
  };
  await page.clock.setFixedTime(new Date(now));
  return {page,repo,failures,packets,writes,visits,saved,stable,action,grants};
}

test('daily dream care uses the garden grant alone, preserves a dormant old pot and needs no model',async t=>{
  const legacy={active:{species:'lemon',health:54},dream:{active:{started:now-3000,species:'pinkrose',days:[]}}};
  const {page,repo,saved,packets,failures}=await gardenPage(t,{legacy,permission:false});
  const revision=repo.db.prepare("SELECT revision FROM app_records WHERE domain='remaining-app' AND id='settings'").get().revision;
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision,value:{toggle0:false,behavior4:false}});
  await page.goto(origin,{waitUntil:'networkidle'});
  assert.deepEqual(saved(),legacy);
  const savedCare=page.waitForResponse(r=>r.url().endsWith('/business/page')&&r.request().method()==='PUT');
  t.mock.timers.tick(61000);
  await page.clock.setFixedTime(new Date(now+61000));
  assert.equal((await savedCare).status(),200);
  assert.deepEqual(saved().active,legacy.active);
  assert.ok(saved().dream.active.days[0].char.task);
  await openGarden(page);
  await page.reload({waitUntil:'networkidle'});
  assert.equal(saved().dream.active.days.length,1);
  assert.equal(packets.length,0);
  assert.deepEqual(failures,[]);
});

test('Dream pot and banks grow by local date, never on load, and survive reloading and repeat play',async t=>{
  const {page,action,saved,writes,visits}=await gardenPage(t);
  const assets=[],layers=[],sounds=[];
  page.on('response',r=>{
    if(!r.url().includes('/frontend/garden/'))return;
    const name=r.url().split('/').pop();
    if(name.endsWith('.mp3'))sounds.push([name,r.headers()['content-type']]);
    else if(['bank.webp','sprigs.webp','jellies.webp','cane.webp','foliage0.webp','foliage1.webp','foliage2.webp','shard.webp'].includes(name))layers.push([name,r.headers()['content-type']]);
    else assets.push(r.headers()['content-type']);
  });
  await page.goto(origin,{waitUntil:'networkidle'});
  assert.equal(assets.length,0);
  assert.equal(layers.length,0);
  assert.equal(sounds.length,0);
  const crystal=page.waitForResponse(r=>r.url().endsWith('/garden/shard.webp'));
  await openGarden(page);
  assert.equal((await crystal).status(),200);
  await page.waitForLoadState('networkidle');
  assert.deepEqual(sounds.sort(),[['moonlight.mp3','audio/mpeg'],['touches.mp3','audio/mpeg']]);
  assert.ok(assets.length===7&&assets.every(type=>type==='image/webp'));
  assert.deepEqual(layers.sort(),['bank.webp','cane.webp','foliage0.webp','foliage1.webp','foliage2.webp','jellies.webp','shard.webp','sprigs.webp'].map(key=>[key,'image/webp']));
  assert.equal(await page.locator('.dream-garden h1').innerText(),'梦境花园');
  const title=await page.locator('.dream-garden h1 .dg-wordmark').boundingBox();
  assert.ok(title.width>80&&title.width<=116);
  assert.equal(await page.locator('[data-dream=plant]').count(),3);
  assert.equal(writes.length,0);
  await select(page,'.dg-pot');
  await action('[data-dream=plant][data-value=pinkrose]');
  assert.equal(saved().dream.active.days.length,0);
  for(const n of [0,1,2,3,4,6,12]){
    t.mock.timers.setTime(now+n*oneDay);
    await page.clock.setFixedTime(new Date(now+n*oneDay));
    // A real visit on a later day gets a fresh, time-limited account session.
    if(n){await page.reload();await openGarden(page);}
    await select(page,'.dg-pot');
    await action('[data-dream=care][data-value=water]');
    assert.equal(saved().dream.active.days.at(-1).day,date(n));
    await select(page,'.dg-pot');
    await select(page,'[data-dream=care][data-value=dust]');
  }
  assert.equal(writes.length,8);
  assert.equal(saved().dream.active.days.length,7);
  await select(page,'.dg-call');
  await action('[data-dream=archive]');
  assert.equal(saved().dream.active,undefined);
  assert.equal(saved().dream.beds[0].species,'pinkrose');
  assert.equal(saved().journal.pinkrose.count,1);
  await page.locator('.dream-garden canvas').tap({position:{x:22,y:350}});
  const first=page.locator('dialog[open] [data-dream-bed="0"]:visible');
  assert.equal(await first.locator('li').count(),7);
  assert.match(await first.locator('h3').innerText(),/粉玫瑰/);
  await page.reload();
  await openGarden(page);
  assert.equal(await page.locator('[data-dream=plant]').count(),4);
  await select(page,'[data-couple-panel=dream-journal]');
  await select(page,'[data-couple-dialog=dream-journal] [data-dream=specimen]');
  const entry=page.locator('dialog[open] [data-dream-bed]:visible');
  await checkGardenInk(entry,['h3','figcaption','label','textarea','.dg-primary','.dg-track button span']);
  await checkGardenInk(page.locator('dialog[open]'),['.dg-album p','.dg-seeds button','.dg-turns span']);
  const textSize=el=>globalThis.getComputedStyle(el).fontSize;
  assert.equal(await page.locator('dialog[open] .dg-seeds button').first().evaluate(textSize),'12px');
  assert.equal(await entry.locator('h3').evaluate(textSize),'13px');
  assert.equal(await entry.locator('textarea').evaluate(textSize),'13px');
  assert.match(await entry.locator('textarea').evaluate(el=>globalThis.getComputedStyle(el).fontFamily),/Garden Smiley/);
  const message='一朵花 <b>不改变</b> 🌷';
  await page.locator('[data-couple-dialog=dream-journal] textarea').fill(message);
  await action('[data-dream=comment]');
  assert.equal(saved().dream.beds[0].user,message);
  assert.equal(writes.length,10);
  assert.deepEqual(visits,[]);
});

test('Archived flowers keep their own paired markings across reloads, even for the same species',async t=>{
  const beds=[-16,-8].map((n,k)=>({
    species:'pinkrose',started:now+n*oneDay,movedAt:now+(n+7)*oneDay,
    days:Array.from({length:7},(_,d)=>{
      const at=now+(n+d)*oneDay;
      return {day:date(n+d),user:{task:'water',at},...(d<k&&{char:{task:'sun',at:at+500}})};
    })
  }));
  const {page,writes}=await gardenPage(t,{dream:{beds}});
  const portrait=async index=>{
    const entry=page.locator('[data-dream-bed="'+index+'"]');
    await select(page,index?'[data-dream=specimen][data-value="1"]':'[data-dream=previous]');
    await entry.waitFor({state:'visible'});
    const picture=entry.locator('figure');
    assert.equal(await picture.count(),1);
    await picture.locator('canvas').waitFor();
    assert.match(await picture.innerText(),index?/右岸.*双色花纹/:/左岸/);
    return picture.locator('canvas').evaluate(canvas=>canvas.toDataURL());
  };
  await page.goto(origin);
  await openGarden(page);
  await select(page,'[data-couple-panel=dream-journal]');
  assert.equal(await page.locator('[data-dream-bed] canvas').count(),0);
  const paired=await portrait(1);
  assert.notEqual(paired,await portrait(0));
  await page.reload();
  await openGarden(page);
  await select(page,'[data-couple-panel=dream-journal]');
  assert.equal(await portrait(1),paired);
  assert.equal(writes.length,0);
});

test('The sweet pea has glass controls and a signed letter and seed parcel resting on the ledge',async t=>{
  const days=Array.from({length:7},(_,i)=>({
    day:date(i-6),user:{task:'water',at:now+(i-6)*oneDay},
    ...([1,4].includes(i)&&{char:{task:'sun',at:now+(i-6)*oneDay+100}})
  }));
  const dream={active:{species:'sweetpea',started:now-6*oneDay,days},gift:'peony',
    recent:[{at:now,note,actions:['seed'],seed:'peony'}],watched:[{at:now-500,note,watchedAt:now}]};
  const {page,writes,action,saved}=await gardenPage(t,{dream});
  const media=[],blossoms=[];
  page.on('response',r=>{
    if(r.url().includes('/frontend/garden/')&&r.url().endsWith('.mp3'))media.push([r.status(),r.headers()['content-type']]);
    if(r.url().includes('/frontend/garden/petals'))blossoms.push([r.url().split('/').pop(),r.headers()['content-type']]);
  });
  await page.goto(origin);
  await openGarden(page,true,()=>assert.deepEqual(media,[]));
  assert.deepEqual(blossoms,[['petals0.webp','image/webp']]);
  assert.equal(await page.locator('.dream-garden>footer .dg-orb').count(),2);
  assert.equal(await page.locator('.dg-dots .paired').count(),2);
  assert.equal(await page.locator('.dg-call').innerText(),'移入花园');
  await page.waitForLoadState('networkidle');
  assert.deepEqual(media,[[200,'audio/mpeg'],[200,'audio/mpeg']]);
  for(const [width,height] of [[320,568],[390,844]]){
    await page.setViewportSize({width,height});
    const scene=await page.locator('.dream-garden').boundingBox();
    for(const key of ['.dg-letter','.dg-gift']){
      const item=await page.locator(key).boundingBox();
      const y=(item.y+item.height/2-scene.y)/scene.height;
      assert.ok(y>.766&&y<.864);
      const x=(item.x+item.width/2-scene.x)/scene.width;
      assert.ok(key==='.dg-letter'?x<.28:x>.72);
    }
  }
  const toast=page.locator('.dream-garden>.dg-toast');
  await toast.evaluate(el=>{el.textContent='今天已经照料过，可以随时再来。';});
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const checkFace=async selector=>{
    await page.evaluate(()=>globalThis.document.fonts.ready);
    const {root}=await cdp.send('DOM.getDocument');
    const {nodeId}=await cdp.send('DOM.querySelector',{nodeId:root.nodeId,selector});
    const {fonts}=await cdp.send('CSS.getPlatformFontsForNode',{nodeId});
    assert.ok(fonts.some(f=>f.isCustomFont&&/smiley|得意/i.test(f.familyName)&&f.glyphCount>0),selector+JSON.stringify(fonts));
  };
  await checkFace('.dream-garden>.dg-toast');
  await checkFace('.dream-garden footer .dg-status>span:first-child');
  await checkFace('.dream-garden footer .dg-glass');
  assert.deepEqual(await toast.evaluate(el=>{
    const css=globalThis.getComputedStyle(el);
    return [css.color,css.fontSize,css.backgroundImage.includes('gradient'),css.textShadow!=='none'];
  }),['rgb(255, 241, 205)','13px',true,true]);
  await toast.evaluate(el=>{el.textContent='';});
  await select(page,'.dg-letter');
  await checkFace('dialog[open] blockquote p');
  await checkFace('dialog[open] blockquote footer span');
  await checkFace('dialog[open] h2');
  await checkGardenInk(page.locator('dialog[open]'),['h2','h3','blockquote p','blockquote footer','.dg-present','.sheet-close']);
  assert.equal(await page.locator('dialog[open] h2').evaluate(el=>globalThis.getComputedStyle(el).fontSize),'15px');
  assert.equal(await page.locator('dialog[open] blockquote p').first().evaluate(el=>globalThis.getComputedStyle(el).fontSize),'13px');
  await cdp.detach();
  assert.match(await page.locator('dialog[open] blockquote').first().innerText(),/Synthetic a/);
  await page.keyboard.press('Escape');
  await page.waitForLoadState('networkidle');
  assert.deepEqual(media,[[200,'audio/mpeg'],[200,'audio/mpeg']]);
  for(const key of ['music','effects']){
    const selector='[data-dream='+key+']';
    await select(page,selector);
    assert.equal(await page.locator(selector).getAttribute('aria-pressed'),'false');
  }
  await select(page,'.dg-shards');
  const dialog=page.locator('dialog[open]');
  assert.ok(await dialog.evaluate(async el=>{
    const loaded=await el.ownerDocument.fonts.load('600 22px "Petal Serif"','梦境碎片');
    return loaded.length>0&&el.scrollWidth<=el.clientWidth+1;
  }));
  await checkGardenInk(dialog,['.dg-cache strong','[data-dream=exchange]']);
  assert.equal(await dialog.locator('.dg-cache .dg-crystal').count(),1);
  assert.equal(await dialog.locator('[data-dream=exchange] .dg-crystal').count(),1);
  assert.equal(writes.length,0);
  await action('dialog[open] [data-dream=exchange]');
  assert.equal(saved().dream.shardsSpent,3);
  assert.notEqual(saved().dream.found[0],'peony');
  assert.equal(await page.locator('.dg-shards').innerText(),'0');
  await action('.dg-gift');
  assert.equal(saved().dream.found[1],'peony');
  assert.equal(await page.locator('.dg-gift').count(),0);
  assert.equal(await page.locator('.dg-letter').count(),1);
  assert.equal(await page.locator('[data-dream=music]').getAttribute('aria-pressed'),'false');
  await page.reload();
  await openGarden(page);
  await select(page,'.dg-shards');
  assert.ok(await page.locator('[data-dream=exchange]').isDisabled());
  assert.equal(writes.length,2);
});

test('Garden audio decodes the seven cues, keeps one loop through a redraw and suspends on exit',async t=>{
  const active={species:'tulip',started:now-4*oneDay,days:[-4,-3,-2,-1].map(n=>({
    day:date(n),user:{task:'water',at:now+n*oneDay}
  }))};
  const {page,writes,action}=await gardenPage(t,{dream:{active}});
  await page.addInitScript(()=>{
    const events=globalThis.gardenSounds=[];
    const connect=globalThis.AudioNode.prototype.connect;
    globalThis.AudioNode.prototype.connect=function(node,...args){
      if(node===this.context.destination&&!globalThis.gardenMeter){
        const meter=this.context.createAnalyser(),samples=new Float32Array(meter.fftSize);
        globalThis.gardenMeter=meter;
        connect.call(this,meter);
        const sample=()=>{
          meter.getFloatTimeDomainData(samples);
          globalThis.gardenPeak=Math.max(...samples);
          if(globalThis.gardenPeak<=.001)globalThis.requestAnimationFrame(sample);
        };
        sample();
      }
      return connect.call(this,node,...args);
    };
    const proto=globalThis.AudioBufferSourceNode.prototype;
    const start=proto.start;
    proto.start=function(...args){
      globalThis.gardenContext=this.context;
      events.push(this.loop?'loop':args[1]);
      return start.apply(this,args);
    };
  });
  await page.goto(origin);
  const events=()=>page.evaluate(()=>globalThis.gardenSounds);
  await openGarden(page,true,async()=>assert.deepEqual(await events(),[]));
  await page.waitForFunction(()=>globalThis.gardenSounds.includes('loop'));
  assert.deepEqual(await events(),['loop']);
  await page.waitForFunction(()=>globalThis.gardenContext.state==='running'&&globalThis.gardenContext.currentTime>.1);
  await page.waitForFunction(()=>globalThis.gardenPeak>.001);
  await select(page,'.dg-jelly.far');
  await page.waitForFunction(()=>globalThis.gardenSounds.length===2);
  await page.locator('.dream-garden canvas').tap({position:{x:25,y:460}});
  await select(page,'.dg-shards');
  await page.keyboard.press('Escape');
  for(const task of ['water','sun','dust','prune']){
    await select(page,'.dg-pot');
    const button='[data-dream=care][data-value='+task+']';
    if(task==='water')await action(button);
    else await select(page,button);
  }
  const played=await events();
  assert.equal(played.filter(key=>key==='loop').length,1);
  assert.deepEqual(played.filter(Number.isFinite).sort((a,b)=>a-b),[0,2,4,6,8,10,12]);
  await select(page,'[data-dream=effects]');
  await select(page,'.dg-jelly.far');
  assert.deepEqual(await events(),played);
  await select(page,'.dream-garden [data-together-tab=overview]');
  await page.waitForFunction(()=>globalThis.gardenContext.state==='suspended');
  await select(page,'[data-together-tab=plant]');
  await page.waitForFunction(()=>globalThis.gardenContext.state==='running');
  assert.deepEqual(await events(),played);
  assert.equal(writes.length,1);
});

test('A visit uses one local model request per eligible page only for the opted-in desktop partner',async t=>{
  const {page,packets,writes,visits,saved,action,grants}=await gardenPage(t,{provider:true});
  await page.goto(origin,{waitUntil:'networkidle'});
  await openGarden(page);
  await select(page,'[data-couple-panel=dream-notes]');
  await action('[data-dream=visits]');
  assert.ok(saved().dream.enabled);
  assert.equal(visits.length,0);
  const before=saved('b');
  for(let n=1;n<=2;n++){
    if(n===2){
      // Close the earlier document before the simulated overnight gap, so its
      // foreground poll cannot run against an expired session.
      await page.goto('about:blank');
      t.mock.timers.tick(oneDay);
      await page.clock.setFixedTime(new Date(now+oneDay));
      await page.goto(origin,{waitUntil:'networkidle'});
    }else await page.reload({waitUntil:'networkidle'});
    assert.equal(visits.length,n);
    assert.equal(visits.at(-1).role,'a');
    assert.equal(packets.length,n);
    assert.equal(packets.at(-1).tools,undefined);
    const input=JSON.parse(packets.at(-1).messages.at(-1).content);
    assert.equal(input.character.personality,'Voice a');
    assert.equal(input.history,undefined);
    assert.equal(saved().dream.recent.length,n);
    if(n===2){
      assert.deepEqual(input.recentGardenNotes,[visitText(packets[0])]);
      assert.notEqual(saved().dream.recent[0].note,saved().dream.recent[1].note);
    }
    assert.equal(saved().dream.recent[0].note,visitText(packets.at(-1)));
    assert.equal(saved().dream.recent[0].actions.length,input.actions.length);
    await openGarden(page);
    await select(page,'.dream-garden [data-together-tab=overview]');
    await select(page,'[data-together-tab=plant]');
    await page.evaluate(()=>{
      globalThis.document.dispatchEvent(new globalThis.Event('visibilitychange'));
      globalThis.dispatchEvent(new globalThis.Event('online'));
      globalThis.dispatchEvent(new globalThis.Event('pageshow'));
    });
    await page.waitForLoadState('networkidle');
    assert.equal(visits.length,n);
  }
  assert.equal(packets.length,2);
  assert.notEqual(visits[0].page,visits[1].page);
  assert.equal(writes.length,3);
  assert.deepEqual(saved('b'),before);
  grants.remove('a','garden.read');
  const state=saved();
  await page.reload({waitUntil:'networkidle'});
  assert.equal(packets.length,2);
  assert.deepEqual(saved(),state);
});

test('a second page on the same day cares for a new plant without another garden note or model request',async t=>{
  const {page,repo,packets,visits,saved,failures}=await gardenPage(t,{provider:true,dream:{enabled:true}});
  await page.goto(origin,{waitUntil:'networkidle'});
  assert.equal(packets.length,1);
  const garden=saved(),recent=structuredClone(garden.dream.recent);
  assert.equal(recent.length,1);
  garden.dream.active={species:'pinkrose',started:now,days:[]};
  const space=repo.social.read('a','garden').couples[0];
  repo.social.saveRecord(randomUUID(),{domain:'couple',role:'a',id:'a',expectedRevision:space.revision,value:{garden}});
  await page.reload({waitUntil:'networkidle'});
  assert.equal(visits.length,2);
  assert.equal(packets.length,1);
  assert.deepEqual(saved().dream.recent,recent);
  assert.ok(saved().dream.active.days[0].char.task);
  assert.deepEqual(failures,[]);
});

test('A pending invitation hides only its own copy, even when visits share a timestamp',async t=>{
  const invite={at:now,note:'Tap a jellyfish together?'};
  const recent=[
    {at:now,actions:['note'],note:'A second note by the pond.'},
    {at:now,actions:['touch'],note:invite.note},
    {...invite,actions:['invite','note']}
  ];
  const {page,saved,visits,writes}=await gardenPage(t,{dream:{invite,inviteDay:date(0),recent}});
  await page.goto(origin);
  await openGarden(page);
  await select(page,'footer [data-couple-panel=dream-notes]');
  const dialog=page.locator('[data-couple-dialog=dream-notes][open]');
  await dialog.waitFor();
  assert.deepEqual(await dialog.locator('blockquote p').allTextContents(),[invite.note,recent[0].note,recent[1].note]);
  assert.equal(await dialog.locator('[data-dream=watch]').count(),1);
  assert.equal(await dialog.getByText(recent[0].note,{exact:true}).isVisible(),true);
  await dialog.locator('[data-dg-turn="1"]').tap();
  assert.equal(await dialog.locator('[data-dg-page]:visible blockquote p').innerText(),recent[1].note);
  assert.deepEqual(saved().dream.recent,recent);
  assert.equal(visits.length+writes.length,0);
});

test('A pending invitation stays on the entrance until both watch, with a signed note, seed and paired mark',async t=>{
  const at=now-2*oneDay;
  const {page,saved,action,visits}=await gardenPage(t,{dream:{
    active:{started:now-4*oneDay,species:'pinkrose',days:[{day:date(0),char:{task:'sun',at:now-10}}]},
    invite:{at,note},gift:'peony',inviteDay:date(-2)
  }});
  await page.goto(origin);
  await openGarden(page);
  await select(page,'.dream-garden [data-together-tab=overview]');
  assert.equal(await page.locator('.dream-invited').count(),1);
  await select(page,'[data-together-tab=plant]');
  await select(page,'.dg-jelly.waiting');
  const signed=await page.locator('[data-couple-dialog=dream-notes] blockquote').first().innerText();
  assert.match(signed,/Synthetic a/);
  assert.ok(signed.includes(note));
  await action('[data-dream=watch]');
  assert.equal(saved().dream.watched[0].note,note);
  assert.equal(saved().dream.invite,undefined);
  await action('.dg-gift');
  assert.deepEqual(saved().dream.found,['peony']);
  await select(page,'.dg-pot');
  await action('[data-dream=care][data-value=sun]');
  assert.equal(await page.locator('.dg-dots .paired').count(),1);
  assert.equal(saved().dream.active.days.length,1);
  await page.reload();
  await openGarden(page);
  assert.equal(await page.locator('.dg-invite').count(),0);
  assert.equal(saved().dream.watched.length,1);
  assert.equal(visits.length,0);
});

test('Dragging a tool needs a drop over the pot, repeat gestures stay visual, and reduced motion still allows care',async t=>{
  const active={species:'pinkrose',started:now-3*oneDay,days:[-3,-2,-1].map(i=>({
    day:date(i),user:{task:'water',at:now+i*oneDay}
  }))};
  const {page,writes,saved,stable}=await gardenPage(t,{dream:{active}});
  await page.setViewportSize({width:320,height:568});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto(origin);
  await openGarden(page);
  const pixels=()=>page.locator('.dream-garden canvas').evaluate(c=>c.toDataURL());
  const before=await pixels();
  await select(page,'.dg-pot');
  const drag=async (tool,x,y)=>{
    const box=await page.locator('[data-dream=care][data-value='+tool+']').boundingBox();
    await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
    await page.mouse.down();
    await page.mouse.move(x,y,{steps:5});
    await page.mouse.up();
  };
  await drag('water',16,100);
  assert.equal(await page.locator('.dg-tools').isVisible(),true);
  assert.equal(writes.length,0);
  assert.equal(await pixels(),before);
  const committed=page.waitForResponse(r=>r.url().endsWith('/business/page')&&r.request().method()==='PUT');
  const device=await page.context().newCDPSession(page);
  const handle=await page.locator('[data-dream=care][data-value=prune]').boundingBox();
  const touch=(type,x,y)=>device.send('Input.dispatchTouchEvent',{type,touchPoints:x?[{x,y}]:[]});
  await touch('touchStart',handle.x+handle.width/2,handle.y+handle.height/2);
  await touch('touchMove',210,450);
  await touch('touchMove',155,368);
  await touch('touchEnd');
  assert.equal((await committed).status(),200);
  await stable();
  assert.equal(saved().dream.active.days[3].user.task,'prune');
  assert.equal(writes.length,1);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await select(page,'.dg-pot');
  await drag('water',160,380);
  const frame=await pixels();
  await page.waitForFunction(frame=>globalThis.document.querySelector('.dream-garden canvas').toDataURL()!==frame,frame);
  assert.notEqual(await pixels(),frame);
  assert.equal(writes.length,1);
  assert.equal(saved().dream.active.days.length,4);
});

function floweringBed(index){
  return {species:'pinkrose',started:now-(index+1)*8*oneDay,movedAt:now-index*8*oneDay,
    days:Array.from({length:7},(_,i)=>({day:date(i-index*8-8),user:{task:'water',at:now+(i-index*8-8)*oneDay}}))};
}

test('The flower album opens a separate specimen and returns to flowers without expanding a row',async t=>{
  const beds=[floweringBed(1),floweringBed(0)];
  const {page,writes,visits}=await gardenPage(t,{dream:{beds}});
  await page.setViewportSize({width:320,height:568});
  await page.goto(origin);
  await openGarden(page);
  await select(page,'[data-couple-panel=dream-journal]');
  const album=page.locator('dialog[open]');
  assert.equal(await album.locator('details,summary').count(),0);
  const rose=album.locator('[data-dream=specimen][data-value="1"]');
  await rose.tap();
  const flower=album.locator('[data-dream-bed="1"]');
  await flower.locator('figure canvas').waitFor();
  assert.equal(await rose.isVisible(),false);
  await flower.locator('[data-dg-day="0"]').tap();
  await flower.locator('[data-dg-event="0"]').waitFor();
  await select(page,'[data-dream=previous]:visible');
  await album.locator('[data-dream-bed="0"] figure canvas').waitFor();
  assert.equal(await flower.isVisible(),false);
  await select(page,'[data-dream=album]:visible');
  await rose.waitFor();
  assert.ok(await album.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await album.locator('.dg-album [data-dg-turn="1"]').tap();
  const preview=album.locator('.dg-seeds [data-dream=preview]:visible').first();
  await preview.tap();
  await album.locator('.dg-preview h3').waitFor();
  await select(page,'[data-dream=album]:visible');
  assert.equal(await preview.evaluate(el=>el.ownerDocument.activeElement===el),true);
  const area=await album.locator('.dg-album .dg-seeds:visible').boundingBox();
  const device=await page.context().newCDPSession(page);
  for(const [type,x] of [['touchStart',.18],['touchMove',.38],['touchMove',.76],['touchEnd',0]]){
    await device.send('Input.dispatchTouchEvent',{type,touchPoints:x?[{x:area.x+x*area.width,y:area.y+48}]:[]});
  }
  await rose.waitFor();
  assert.equal(await album.locator('[data-dream-bed]:visible,.dg-preview:visible').count(),0);
  assert.equal(writes.length+visits.length,0);
});

test('Hydrangea leaves fill the crown above the soil between its flowering shoots',async t=>{
  const {page,writes}=await gardenPage(t,{dream:{active:{...floweringBed(0),species:'hydrangea'},found:['hydrangea']}});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin);
  await openGarden(page);
  const coverage=await page.locator('.dream-garden canvas').evaluate(c=>{
    const {data}=c.getContext('2d').getImageData(c.width*.44,c.height*.59,c.width*.12,c.height*.067);
    let leaves=0;
    for(let i=0;i<data.length;i+=4){
      if(data[i+1]>data[i]+4&&data[i+1]>data[i+2]+16)leaves++;
    }
    return leaves*4/data.length;
  });
  assert.ok(coverage>.25,'green leaf coverage at the crown: '+coverage);
  assert.equal(writes.length,0);
});

test('Sweet pea keeps its violet folds against the pool while the pearl camellia retains bright petals',async t=>{
  const beds=['sweetpea','camellia'].map((species,n)=>({...floweringBed(1-n),species}));
  const {page,writes}=await gardenPage(t,{dream:{beds,found:['camellia']}});
  await page.goto(origin);
  await openGarden(page);
  await select(page,'[data-couple-panel=dream-journal]');
  await select(page,'[data-dream=specimen][data-value="0"]');
  const sample=async index=>page.locator('[data-dream-bed="'+index+'"] figure canvas').evaluate(c=>{
    const rgba=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
    let total=0,color=0,lights=0;
    for(let i=0;i<rgba.length;i+=4){
      const r=rgba[i],g=rgba[i+1],b=rgba[i+2];
      if(rgba[i+3]<220||g>r+4||r>b+80&&g>b+40)continue;
      const high=Math.max(r,g,b),low=Math.min(r,g,b);
      color+=(high-low)/Math.max(high,1);
      if(high>243&&low>183)lights++;
      total++;
    }
    return {saturation:color/total,highlights:lights/total};
  });
  const pea=await sample(0);
  await select(page,'[data-dream=next]');
  const white=await sample(1);
  t.diagnostic(JSON.stringify({pea,white}));
  assert.ok(pea.saturation>.32&&pea.highlights>.15);
  assert.ok(white.saturation<.26&&white.highlights>.3);
  assert.equal(writes.length,0);
});

test('Rose petals catch the light and both transplanted plants cover the tiled rim on tall screens',async t=>{
  const {page,writes}=await gardenPage(t,{dream:{active:floweringBed(0),beds:[floweringBed(2),floweringBed(1)]}});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin);
  await openGarden(page);
  const {light,coverage}=await page.locator('.dream-garden canvas').evaluate(c=>{
    const w=c.width,h=c.height,data=c.getContext('2d').getImageData(0,0,w,h).data;
    let lit=0,pink=0;
    const coverage=[0,0];
    for(let i=0;i<data.length;i+=4){
      const x=i/4%w/w,y=Math.floor(i/4/w)/h;
      const r=data[i],g=data[i+1],b=data[i+2];
      // Use the large blossom above the pot, excluding the pink arch reflections.
      if(x>.32&&x<.52&&y>.43&&y<.57&&r>202&&r-b>15&&r-g>23){
        pink++;
        if(r>=246)lit++;
      }
      // Near each outer wall, test the leaves/petals where the coping meets the water.
      if((x<.075||x>.925)&&y>.396&&y<.414&&(g>b+3||r>b+12))coverage[Number(x>.5)]++;
    }
    return {light:lit/Math.max(pink,1),coverage:coverage.map(n=>n/(w*h*.075*.018))};
  });
  t.diagnostic(JSON.stringify({light,coverage}));
  assert.ok(coverage.every(value=>value>.3),'The planting must touch both banks');
  assert.ok(light>.52,'The pink petals need a broad luminous face');
  assert.equal(writes.length,0);
});

test('The moon and its arches keep equal horizontal and vertical scale on tall and short phones',async t=>{
  const {page,writes}=await gardenPage(t);
  await page.addInitScript(()=>{
    const proto=globalThis.CanvasRenderingContext2D.prototype,draw=proto.drawImage;
    globalThis.moonScales=[];
    proto.drawImage=function(source,...args){
      if(source.src?.endsWith('/garden/pool.webp')){
        const {width:w,height:h}=source;
        const [sx,sy,sw,sh,,,dw,dh]=args.length===8?args:[0,0,w,h,...args];
        if(sx<=.63*w&&sx+sw>=.63*w&&sy<=.2*h&&sy+sh>=.2*h){
          const matrix=this.getTransform();
          globalThis.moonScales.push({width:globalThis.innerWidth,ratio:matrix.a*(dw??w)/sw/(matrix.d*(dh??h)/sh)});
        }
      }
      return draw.call(this,source,...args);
    };
  });
  await page.setViewportSize({width:390,height:880});
  await page.goto(origin);
  await openGarden(page);
  for(const [width,height] of [[390,880],[375,630]]){
    await page.setViewportSize({width,height});
    await page.waitForFunction(w=>globalThis.moonScales.at(-1)?.width===w,width);
    const ratio=await page.evaluate(()=>globalThis.moonScales.at(-1).ratio);
    assert.ok(Math.abs(ratio-1)<.005,'Moon aspect ratio at '+width+' × '+height+' was '+ratio);
  }
  assert.equal(writes.length,0);
});

test('Hiding the controls, stroking the pool and tapping jellyfish do not save or wake a role',async t=>{
  const bed={species:'pinkrose',started:now-8*oneDay,movedAt:now,
    days:Array.from({length:7},(_,i)=>({day:date(i-7),user:{task:'water',at:now+(i-7)*oneDay}}))};
  const {page,writes,visits}=await gardenPage(t,{dream:{beds:[bed]}});
  await page.setViewportSize({width:320,height:568});
  await page.goto(origin);
  await openGarden(page);
  const toggle=page.locator('.dg-view'),top=page.locator('.dream-garden>header');
  await toggle.tap();
  await top.waitFor({state:'hidden'});
  assert.equal(await toggle.getAttribute('aria-pressed'),'true');
  await toggle.tap({position:{x:16,y:255}});
  await top.waitFor();
  assert.equal(await toggle.getAttribute('aria-pressed'),'false');
  await toggle.tap();
  await page.keyboard.press('Escape');
  await top.waitFor();
  await select(page,'.dg-jelly.far');
  await page.mouse.move(30,323);
  await page.mouse.down();
  await page.mouse.move(20,239,{steps:10});
  await page.mouse.up();
  assert.equal(await page.locator('dialog[open]').count(),0);
  await page.locator('.dream-garden canvas').tap({position:{x:20,y:239}});
  await page.locator('[data-dream-bed="0"]').waitFor({state:'visible'});
  assert.equal(writes.length+visits.length,0);
});

test('A missing pool image can be retried inside the garden without saving or waking the partner',async t=>{
  const {page,writes,visits}=await gardenPage(t);
  await page.route('**/frontend/garden/pool.webp',route=>route.abort(),{times:1});
  await page.goto(origin);
  await openGarden(page,false);
  await page.locator('.dream-garden.art-missing').waitFor();
  assert.equal(await page.locator('[data-dream=reload-art]').isVisible(),true);
  await select(page,'[data-dream=reload-art]');
  await page.waitForFunction(()=>globalThis.document.querySelector('.dream-garden canvas')?.width>300);
  assert.equal(await page.locator('.art-missing').count(),0);
  assert.equal(writes.length+visits.length,0);
});

test('An earlier pot cannot block Dream Garden and its journal and care data survive planting and reload',async t=>{
  const legacy={active:{species:'rose',health:12,care:3,slot:0,started:opened,careEpoch:opened,
    careLog:[{who:'user',task:'water',at:opened}]},journal:{rose:{count:1,user:'旧评语 🌹',charNote:'My first rose.'}}};
  const {page,writes,saved,action,visits}=await gardenPage(t,{legacy});
  await page.goto(origin);
  await openGarden(page,false);
  assert.equal(await page.locator('[data-garden-health],[data-garden-action]').count(),0);
  assert.equal(await page.locator('.dream-garden h1').innerText(),'梦境花园');
  assert.deepEqual(saved(),legacy);
  assert.equal(writes.length,0);
  await select(page,'.dg-pot');
  await action('[data-dream=plant][data-value=pinkrose]');
  assert.equal(saved().dream.active.species,'pinkrose');
  assert.deepEqual(saved().dream.active.days,[]);
  assert.deepEqual(saved().active,legacy.active);
  assert.deepEqual(saved().journal,legacy.journal);
  assert.equal(writes.length,1);
  await page.reload();
  await openGarden(page);
  await select(page,'[data-couple-panel=dream-journal]');
  assert.equal(await page.locator('dialog[open] [data-dream=old]').count(),0);
  assert.equal(await page.locator('dialog[open] details,dialog[open] summary').count(),0);
  assert.equal(saved().journal.rose.user,'旧评语 🌹');
  assert.equal(saved().journal.rose.charNote,'My first rose.');
  assert.deepEqual(saved().active.careLog,legacy.active.careLog);
  assert.deepEqual(saved().active,legacy.active);
  assert.deepEqual(saved().journal,legacy.journal);
  assert.equal(saved().dream.active.species,'pinkrose');
  assert.equal(writes.length,1);
  assert.equal(visits.length,0);
});

for(const mode of ['open','reload'])test('Slow visit reaches open notes without a second gesture on '+mode,async t=>{
  const gate=Promise.withResolvers();
  const marks={},start=performance.now();
  const mark=k=>{marks[k]=performance.now()-start};
  const {page,saved,visits,packets,writes}=await gardenPage(t,{provider:true,dream:{enabled:true},
    respond:async()=>{mark('model');await gate.promise;mark('headers')}});
  if(mode==='reload'){
    await page.addInitScript(()=>{
      if(globalThis.name!=='ready-to-reload')
        Object.defineProperty(globalThis.document,'hidden',{value:true});
    });
    await page.goto(origin,{waitUntil:'networkidle'});
    assert.equal(visits.length,0);
    await page.evaluate(()=>{globalThis.name='ready-to-reload';});
  }
  const gets=[];
  const batch=AgentBudget.prototype.batch;
  let batches=0;
  t.mock.method(AgentBudget.prototype,'batch',function(calls,...rest){
    if(calls[0]?.name==='visit_dream_garden'){
      batches++;
      mark('tool');
      const result=batch.call(this,calls,...rest);
      mark('planned');
      return result;
    }
    return batch.call(this,calls,...rest);
  });
  page.on('request',r=>{
    if(r.url().endsWith('/garden-visit'))mark('post');
    if(r.url().endsWith('/business/page')){
      if(r.method()==='PUT')mark('put');
      else gets.push(Math.round(performance.now()-start));
    }
  });
  page.on('response',r=>{
    if(r.url().endsWith('/garden-visit'))mark('receipt');
    if(r.url().endsWith('/business/page')&&r.request().method()==='PUT')mark('saved');
  });
  mark('open');
  if(mode==='reload')await page.reload({waitUntil:'domcontentloaded'});
  else await page.goto(origin,{waitUntil:'domcontentloaded'});
  await page.locator('#dock [data-go=messages]').click({trial:true});
  mark('ready');
  await openGarden(page);
  await select(page,'[data-couple-panel=dream-notes]');
  const dialog=page.locator('[data-couple-dialog=dream-notes][open]');
  await dialog.waitFor();
  mark('notes');
  let reads=0;
  const readback=page.waitForResponse(r=>r.url().endsWith('/business/page')&&r.request().method()==='GET'&&marks.saved&&++reads===2);
  gate.resolve();
  await readback;
  mark('read');
  try{await dialog.getByText(visitText(packets[0]),{exact:true}).first().waitFor({timeout:1400});mark('visible');}
  finally{t.diagnostic(JSON.stringify({marks,gets,batches,visits:visits.length,models:packets.length,puts:writes.length}));}
  assert.equal(saved().dream.recent[0].note,visitText(packets[0]));
  assert.equal(visits.length,1);
  assert.equal(packets.length,1);
  assert.equal(writes.length,1);
  assert.ok(marks.notes<marks.headers);
  assert.equal(batches,1);
  assert.equal(gets.length,4);
});

const noteFromAnotherPage=repo=>repo.apps.apply(randomUUID(),{action:'edit',kind:'note',id:'other',
  revision:0,value:{id:'other',body:'Keep this separate note.'}});

for(const mode of ['local note','pending note','external note','same role','another role','legacy date','lost receipt'])
test('Garden recovery keeps one generation and one committed visit after '+mode,async t=>{
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  const {page,repo,saved,writes,packets,visits,failures,stable}=await gardenPage(t,{
    dream:{enabled:true,active:{species:'pinkrose',started:now-60000,days:[]}},provider:true,
    legacyDate:mode==='legacy date'?'2026-12-05':undefined,
    respond:()=>{started.resolve();return release.promise;}
  });
  if(mode==='lost receipt')await page.addInitScript(()=>{
    const send=globalThis.fetch;
    let missed=false;
    globalThis.fetch=async(url,options)=>{
      if(String(url).includes('/page-receipt?')&&!missed){missed=true;throw TypeError('receipt disconnected');}
      const response=await send(url,options);
      if(String(url).endsWith('/business/page')&&options.method==='PUT')throw TypeError('response disconnected');
      return response;
    };
  });
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  const other=saved('b');
  const report=page.waitForResponse('**/token-bill/result');
  try{
    await started.promise;
    if(mode==='local note'||mode==='pending note'){
      await page.locator('#dock [data-go=messages]').waitFor();
      const app=page.locator('[data-desktop-app="备忘录"]');
      for(let i=1;i<=3&&!await app.count();i++)await select(page,'[data-desktop-page="'+i+'"]');
      await app.tap();
      await select(page,'[data-action=newNote]');
      await page.locator('.notes-editor textarea[name=body]').fill('Keep this separate note.');
      const noteSave=page.waitForResponse(r=>r.url().endsWith('/business/page')&&r.request().method()==='PUT');
      if(mode==='pending note')await page.route('**/business/page',async route=>{
        if(route.request().method()==='PUT'&&!route.request().postDataJSON().gardenVisit){
          const result=page.waitForResponse('**/garden-visit');
          release.resolve();
          await (await result).finished();
        }
        await route.fallback();
      });
      await select(page,'.notes-editor button.primary');
      assert.equal((await noteSave).status(),200);
      await stable();
    }else if(mode==='external note')noteFromAnotherPage(repo);
    else if(mode.endsWith('role')){
      const role=mode==='same role'?'a':'b',id=randomUUID();
      repo.conversations.saveMessages(role,id,{action:'append',messages:[{id,profile:{id,role,author:'char',
        kind:'proactive',text:'Keep this reminder.',createdAt:now}}]});
      const poll=page.waitForResponse('**/api/v1/b2/timed-work');
      // The poll headers can arrive before refreshContacts takes the page lock.
      // Wait for its in-lock head check before draining the lock and releasing the visit.
      const refreshed=page.waitForResponse(r=>r.url().endsWith('/business/page')&&r.request().method()==='GET');
      await page.evaluate(()=>globalThis.dispatchEvent(new Event('online')));
      assert.equal((await poll).status(),200);
      assert.equal((await refreshed).status(),200);
      await stable();
    }
  }finally{release.resolve();}
  const bill=await report;
  await stable();
  const gardenWrites=writes.filter(row=>row.gardenVisit);
  if(mode==='external note')assert.deepEqual(failures.shift(),['/api/v1/business/page',409]);
  assert.equal(bill.request().postDataJSON().outcome,'saved');
  assert.equal(packets.length,1);
  assert.equal(visits.length,1);
  assert.equal(gardenWrites.length,mode==='external note'?2:1);
  for(const row of gardenWrites){
    assert.equal(row.changes.length,1);
    assert.equal(row.changes[0].body.role,'a');
    assert.equal(row.gardenVisit,bill.request().postDataJSON().task);
  }
  assert.equal(saved().dream.recent.length,1);
  assert.equal(saved().dream.recent[0].note,visitText(packets[0]));
  assert.equal(saved().dream.active.days.length,1);
  assert.deepEqual(saved('b'),other);
  if(mode.endsWith('note'))assert.equal(repo.apps.read().notes[0].value.body,'Keep this separate note.');
  if(mode.endsWith('role'))assert.equal(repo.conversations.list(mode==='same role'?'a':'b',10).items[0].profile.text,'Keep this reminder.');
  if(mode==='legacy date'){
    const row=repo.social.read('a','garden').couples[0];
    assert.equal(row.payload.date,'2026-12-05');
    assert.throws(()=>repo.social.saveRecord(randomUUID(),{domain:'couple',role:'a',id:'a',
      expectedRevision:row.revision,value:{date:'2026-12-06'}}),/business_social_record_invalid/);
  }
});

for(const mode of ['target','refusal','expiry','two conflicts'])test('Garden recovery stops for '+mode,async t=>{
  const {page,repo,saved,writes,packets,failures}=await gardenPage(t,{provider:true,dream:{enabled:true}});
  let attempts=0;
  await page.route('**/business/page',async route=>{
    if(route.request().method()==='PUT'){
      attempts++;
      if(attempts===1){
        if(mode==='target'){
          const row=repo.social.read('a','garden').couples[0];
          repo.social.saveRecord(randomUUID(),{domain:'couple',role:'a',id:'a',expectedRevision:row.revision,
            value:{garden:{dream:{enabled:false}}}});
        }else if(mode==='refusal'){
          const id=randomUUID();
          repo.conversations.saveMessages('a',randomUUID(),{action:'append',
            messages:[{id,profile:{id,role:'a',author:'user',text:'不要再帮我照顾花园了。',createdAt:now}}]});
        }else{
          noteFromAnotherPage(repo);
          if(mode==='expiry')t.mock.timers.tick(41000);
        }
      }else if(mode==='two conflicts'&&attempts===2){
        repo.apps.apply(randomUUID(),{action:'edit',kind:'note',id:'other',revision:1,value:{id:'other',body:'Newer note'}});
      }
    }
    await route.fallback();
  });
  const bill=page.waitForResponse('**/token-bill/result');
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  const report=(await bill).request().postDataJSON();
  assert.equal(report.outcome,'save_failed');
  assert.equal(report.reason,mode==='expiry'?'timeout':mode==='refusal'?'permission':'conflict');
  assert.equal(packets.length,1);
  assert.equal(writes.length,mode==='target'?1:2);
  for(const write of writes){
    assert.equal(write.gardenVisit,report.task);
    assert.deepEqual(failures.shift(),['/api/v1/business/page',409]);
  }
  assert.equal(saved().dream.recent,undefined);
  if(mode==='target')assert.equal(saved().dream.enabled,false);
  if(mode==='two conflicts')assert.equal(repo.apps.read().notes[0].value.body,'Newer note');
});

test('Garden recovery only checks an uncertain receipt and never resends the write',async t=>{
  const {page,saved,writes,packets}=await gardenPage(t,{provider:true,dream:{enabled:true}});
  await page.addInitScript(()=>{
    const send=globalThis.fetch;
    globalThis.fetch=async(url,options)=>{
      if(String(url).includes('/page-receipt?'))throw TypeError('receipt disconnected');
      const result=await send(url,options);
      if(String(url).endsWith('/business/page')&&options.method==='PUT')throw TypeError('response disconnected');
      return result;
    };
  });
  const bill=page.waitForResponse('**/token-bill/result');
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  assert.equal((await bill).request().postDataJSON().outcome,'save_failed');
  assert.equal((await bill).request().postDataJSON().reason,'unconfirmed');
  assert.equal(writes.length,1);
  assert.equal(packets.length,1);
  assert.equal(saved().dream.recent.length,1);
  const {rows}=await page.evaluate(()=>globalThis.SnowPhoneModelClient.modelSettings('/token-bill'));
  assert.deepEqual(rows.map(row=>[row.task,row.outcome,row.saveReason]),[[writes[0].gardenVisit,'saved',undefined]]);
});

for(const mode of ['before care','before commit'])test('Garden recovery preserves unrelated edits '+mode,async t=>{
  const {page,repo,packets,writes,saved,failures,stable}=await gardenPage(t,{
    dream:{active:{species:'pinkrose',started:now-30000,days:[]}}
  });
  await page.goto(origin,{waitUntil:'networkidle'});
  if(mode==='before care')noteFromAnotherPage(repo);
  let changed=false;
  await page.route('**/business/page',async route=>{
    if(mode==='before commit'&&route.request().method()==='PUT'&&!changed){changed=true;noteFromAnotherPage(repo);}
    await route.fallback();
  });
  const care=page.waitForResponse('**/garden-care');
  const put=page.waitForResponse(r=>r.url().endsWith('/business/page')&&r.request().method()==='PUT');
  put.catch(()=>{});
  t.mock.timers.tick(61000);
  await page.clock.setFixedTime(new Date(now+61000));
  assert.ok((await (await care).json()).id);
  assert.equal((await put).status(),mode==='before commit'?409:200);
  await stable();
  if(mode==='before commit')assert.deepEqual(failures.shift(),['/api/v1/business/page',409]);
  assert.equal(packets.length,0);
  assert.equal(saved().dream.active.days.length,1);
  assert.ok(saved().dream.active.days[0].char.task);
  assert.equal(repo.apps.read().notes[0].value.body,'Keep this separate note.');
});

test('Garden recovery skips a changed pot without starving the next partner',async t=>{
  const dream={active:{species:'pinkrose',started:now-60000,days:[]}};
  const {page,repo,saved,writes,packets,stable}=await gardenPage(t,{dream,second:structuredClone(dream)});
  await page.goto(origin,{waitUntil:'networkidle'});
  const row=repo.social.read('a','garden').couples[0];
  repo.social.saveRecord(randomUUID(),{domain:'couple',role:'a',id:'a',expectedRevision:row.revision,
    value:{garden:{dream:{active:{species:'sweetpea',started:now-500,days:[]}}}}});
  const committed=page.waitForResponse(r=>r.url().endsWith('/business/page')&&r.request().method()==='PUT');
  t.mock.timers.tick(61000);
  await page.clock.setFixedTime(new Date(now+61000));
  assert.equal((await committed).status(),200);
  await stable();
  assert.equal(saved().dream.active.species,'sweetpea');
  assert.equal(saved().dream.active.days.length,0);
  assert.ok(saved('b').dream.active.days[0].char);
  assert.deepEqual(writes.map(batch=>batch.changes[0].body.role),['b']);
  assert.equal(packets.length,0);
});

test('A stale document cannot dispatch a model request or write a visit',async t=>{
  const {page,packets,writes,visits}=await gardenPage(t,{provider:true,dream:{enabled:true}});
  let response;
  await page.route('**/garden-visit',async route=>{
    const body=route.request().postDataJSON();
    body.head.sequence++;
    await route.fallback({postData:JSON.stringify(body)});
  });
  page.on('response',r=>{if(r.url().endsWith('/garden-visit'))response=r;});
  await page.goto(origin,{waitUntil:'networkidle'});
  assert.equal(visits.length,1);
  assert.deepEqual(await response.json(),{});
  assert.equal(packets.length+writes.length,0);
});

test('A late grant withdrawal before the visit write prevents saving',async t=>{
  const {page,saved,packets,grants,failures}=await gardenPage(t,{provider:true,dream:{enabled:true}});
  await page.route('**/business/page',async route=>{
    if(route.request().method()==='PUT')grants.remove('a','garden.read');
    await route.fallback();
  });
  await page.goto(origin,{waitUntil:'networkidle'});
  assert.equal(packets.length,1);
  assert.equal(saved().dream.recent,undefined);
  assert.deepEqual(failures.shift(),['/api/v1/business/page',409]);
  const {rows}=await page.evaluate(()=>globalThis.SnowPhoneModelClient.modelSettings('/token-bill'));
  assert.deepEqual(rows.map(r=>[r.outcome,r.saveReason]),[['save_failed','permission']]);
});

for(const initial of ['hidden','offline'])test('First usable document visits only once after '+initial,async t=>{
  const {page,visits,packets,writes}=await gardenPage(t,{provider:true,dream:{enabled:true}});
  await page.addInitScript(mode=>{
    Object.defineProperty(globalThis.document,'hidden',{configurable:true,value:mode==='hidden'});
    Object.defineProperty(globalThis.navigator,'onLine',{configurable:true,value:mode!=='offline'});
  },initial);
  await page.goto(origin,{waitUntil:'networkidle'});
  assert.equal(visits.length,0);
  const saved=page.waitForResponse(r=>r.url().endsWith('/business/page')&&r.request().method()==='PUT');
  await page.evaluate(()=>{
    delete globalThis.document.hidden;
    delete globalThis.navigator.onLine;
    for(let i=0;i<3;i++){
      globalThis.dispatchEvent(new globalThis.Event('online'));
      globalThis.document.dispatchEvent(new globalThis.Event('visibilitychange'));
    }
  });
  assert.equal((await saved).status(),200);
  await page.waitForLoadState('networkidle');
  assert.equal(visits.length,1);
  assert.equal(writes.length,1);
  assert.equal(packets.length,1);
});

test('A cached page cannot start a visit write after pagehide during the save digest',async t=>{
  const {page,saved,packets,writes}=await gardenPage(t,{provider:true,dream:{enabled:true}});
  await page.addInitScript(()=>{
    const subtle=globalThis.crypto.subtle;
    const digest=subtle.digest.bind(subtle);
    subtle.digest=async(algorithm,data)=>{
      const result=await digest(algorithm,data);
      if(new globalThis.TextDecoder().decode(data).includes('"gardenVisit"')){
        globalThis.dispatchEvent(new globalThis.PageTransitionEvent('pagehide',{persisted:true}));
        globalThis.visitPageHidden=true;
      }
      return result;
    };
  });
  await page.goto(origin,{waitUntil:'networkidle'});
  assert.equal(packets.length,1);
  assert.equal(await page.evaluate(()=>globalThis.visitPageHidden),true);
  assert.equal(writes.length,0);
  assert.equal(saved().dream.recent,undefined);
});

test('Only a committed garden visit settles the bill when the client acknowledgement never arrives',async t=>{
  const {page,packets,saved,writes}=await gardenPage(t,{provider:true,dream:{enabled:true}});
  await page.route('**/token-bill/result',route=>route.abort('failed'));
  const write=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/business/page'));
  await page.goto(origin,{waitUntil:'networkidle'});
  assert.equal((await write).status(),200);
  assert.equal(packets.length,1);
  assert.equal(writes.length,1);
  assert.equal(saved().dream.lastVisit,writes[0].gardenVisit);
  const {rows}=await page.evaluate(()=>globalThis.SnowPhoneModelClient.modelSettings('/token-bill'));
  assert.deepEqual(rows.map(r=>[r.task,r.outcome]),[[writes[0].gardenVisit,'saved']]);
});
