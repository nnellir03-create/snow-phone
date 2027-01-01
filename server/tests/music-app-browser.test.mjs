import {phoneAssets} from './phone-assets.mjs';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {chromium} from 'playwright';

const origin='http://127.0.0.1:8765', prefix='/api/v1/b2/music/';
const read=file=>readFileSync(new URL('../../'+file,import.meta.url),'utf8');
const phone=read('小手机.html').replace('const legacyStore=','SnowPhoneModelClient.privateMusic=true;const legacyStore=');
const assets=new Map(['storage/legacy-store.js','storage/snapshot.js','ai/core-client.js'].map(file=>['/'+file,read(file)]));
const tracks=(label,start)=>[0,1,2].map(i=>({
  originalId:String(start+i),title:label+' '+(i+1),artist:'Synthetic Artist',cover:'',vip:false
}));
const hot=tracks('Chart',31),daily=tracks('Daily',11),search=tracks('Search',51);
const playlist={id:'501',name:'Synthetic Collection',cover:'',count:3};
const sharedCover='https://p1.music.126.net/synthetic-cover.jpg';
const media=id=>prefix+'media/00000000-0000-4000-8000-'+id.padStart(12,'0');

async function openMusic(t,loggedIn=false,seed,bindings){
  const recommendations=seed?daily.map(song=>({...song,cover:sharedCover})):daily;
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const context=await browser.newContext({
    viewport:{width:390,height:844},hasTouch:true,isMobile:true,locale:'zh-CN',serviceWorkers:'block'
  });
  const errors=[];
  let account='11111111-1111-4111-8111-111111111111';
  // Serve only the shipped page and scripts. All API traffic is synthetic, even on loopback.
  await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    if(url.origin!==origin)return route.abort();
    if(path==='/')return route.fulfill({contentType:'text/html; charset=utf-8',
      body:phone.replace('const legacyStore=',bindings?'SnowPhoneModelClient.memoryEnabled=true;const legacyStore=':'const legacyStore=')
        .replace('<title>Snow Phone</title>','<title>Snow Phone</title><meta name="snow-account" content="'+account+'">')});
    if(bindings&&path==='/api/v1/business/memory/bind'){
      const {role,channel}=req.postDataJSON();
      bindings.push({role,channel});
      return route.fulfill({json:{binding:'synthetic-'+role,channel}});
    }
    if(phoneAssets.has(path))return route.fulfill({path:fileURLToPath(new URL('../../'+phoneAssets.get(path),import.meta.url))});
    if(assets.has(path))return route.fulfill({contentType:'text/javascript; charset=utf-8',body:assets.get(path)});
    if(path==='/api/v1/b2/session')return route.fulfill({json:{csrf:'synthetic'}});
    if(!path.startsWith(prefix))return route.fulfill({status:404,json:{}});
    const op=path.slice(prefix.length),id=url.searchParams.get('id');
    if(req.method()==='POST'&&req.headers()['x-snow-csrf']!=='synthetic')return route.fulfill({status:403,json:{}});
    if(op==='qr/check'&&id==='test-login')loggedIn=true;
    if(op==='account/logout')loggedIn=false;
    const json={
      'account/status':{loggedIn},'account/logout':{},
      'qr/new':{id:'test-login',image:'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='},
      'qr/check':{code:loggedIn?803:801},
      hot:{tracks:hot,more:false},daily:{tracks:loggedIn?recommendations:[],more:false},
      playlists:{created:loggedIn?[playlist]:[],collected:[]},tracks:{tracks:id===playlist.id?daily:hot,more:false},
      search:{tracks:url.searchParams.get('q')==='Song'?search:[],more:false},
      featured:{playlists:[{...playlist,id:'502',name:'Synthetic Featured',playCount:42}],more:false},
      artists:{artists:[{id:'503',name:'Synthetic Artist',cover:''}],more:false},
      likes:{ids:[]},lyrics:{lyrics:''},'netease-audio':id?{url:media(id)}:undefined
    }[op];
    return json?route.fulfill({json}):route.fulfill({status:404,json:{}});
  });
  const page=await context.newPage();
  if(seed)await page.addInitScript(state=>{
    if(!globalThis.localStorage.getItem('xiaoshouji-demo-v1'))globalThis.localStorage.setItem('xiaoshouji-demo-v1',JSON.stringify(state));
  },seed);
  page.on('pageerror',error=>errors.push(error.message));
  t.after(()=>assert.deepEqual(errors,[]));
  page.setDefaultTimeout(12000);
  await page.addInitScript(()=>{
    // This page has an account marker but no server schedule.
    globalThis.snowAccount={signal:new AbortController().signal};
    globalThis.Audio=class extends EventTarget{
      paused=true;ended=false;duration=180;currentTime=0;
      constructor(src){super();this.src=src;}
      async play(){
        this.paused=false;globalThis.playingAudio=this;
        this.dispatchEvent(new Event('play'));this.dispatchEvent(new Event('playing'));
      }
      pause(){this.paused=true;this.dispatchEvent(new Event('pause'));}
      removeAttribute(){}load(){}
    };
  });
  const open=async(next=account)=>{
    account=next;
    await page.goto(origin);
    await page.locator('[data-desktop-page="1"]').click();
    await page.locator('[data-desktop-app="听歌"]').click();
    await page.locator('[data-music-tab="home"]').waitFor();
  };
  await open();
  const tab=name=>page.locator('[data-music-tab="'+name+'"]');
  const song=track=>page.locator('[data-music-song]').filter({hasText:track.title});
  const playing=track=>page.waitForFunction(src=>globalThis.playingAudio?.src===src&&!globalThis.playingAudio.paused,media(track.originalId));
  return {page,open,tab,song,playing};
}

test('The second desktop keeps its slots and opens the shared player without starting a song',async t=>{
  const {page,tab}=await openMusic(t);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.evaluate(()=>globalThis.go('home'));
  const card=page.locator('.desktop-music');
  assert.equal(await card.count(),1);
  assert.equal(await page.locator('[data-app-slot]').count(),28);
  assert.ok(await card.locator('[data-music="play"]').isDisabled());
  assert.ok(await card.locator('[data-music-like]').isDisabled());
  assert.ok(await card.locator('#musicSeek').isDisabled());
  for(const width of [320,390]){
    await page.setViewportSize({width,height:640});
    const layout=await card.evaluate(el=>{
      const rect=selector=>el.querySelector(selector).getBoundingClientRect();
      return [el.scrollWidth<=el.clientWidth+1,rect('.desktop-music-art').width>rect('.desktop-music-info').width,
        rect('.desktop-music-art').height>rect('#musicVolume').bottom-rect('.desktop-music-title').top,
        rect('#musicSeek').height>=24,rect('#musicVolume').height>=24,
        el.getBoundingClientRect().bottom<=globalThis.document.querySelector('.desktop-slot').getBoundingClientRect().top];
    });
    assert.deepEqual(layout,[true,true,true,true,true,true]);
  }
  await page.locator('[data-desktop-page="0"]').click();
  assert.equal(await card.count(),0);
  await page.locator('[data-desktop-page="1"]').click();
  await card.locator('[data-action="restoreMusic"]').click();
  assert.equal(await tab('player').getAttribute('aria-current'),'page');
  assert.equal(await page.evaluate(()=>globalThis.playingAudio),undefined);
  assert.equal(await page.locator('[data-music-leave]').count(),0);
});

test('Desktop music idle state offers a single entry to Listen Together without playing or inviting',async t=>{
  const {page,tab}=await openMusic(t,false,{settings:{systemLanguage:'zh-CN'},roles:[],messages:[]});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.evaluate(()=>globalThis.go('home'));
  const card=page.locator('.desktop-music');
  assert.ok(await card.getByText('未在播放',{exact:true}).isVisible());
  assert.equal(await card.locator('img:visible,input:visible,[data-music-like]:visible,.desktop-music-time:visible').count(),0);
  assert.equal(await card.locator('button:visible:enabled').count(),1);
  assert.equal(await card.locator('button:visible:disabled').count(),2);
  const triangle=card.locator('.desktop-music-idle-play');
  const {x,y,width,height}=await triangle.boundingBox();
  await page.touchscreen.tap(x+width/2,y+height/2);
  assert.equal(await tab('player').getAttribute('aria-current'),'page');
  assert.equal(await page.evaluate(()=>globalThis.playingAudio),undefined);
  assert.equal(await page.locator('[data-music-leave]').count(),0);
});

for(const source of ['saved playlist','queued song'])test('Desktop music stays idle until a tap for a '+source,async t=>{
  const local=source==='saved playlist';
  const track=local?{title:'本地示例',artist:'示例歌手',url:'https://example.invalid/synthetic'}:daily[1];
  const {page,song,playing}=await openMusic(t,!local,{settings:{systemLanguage:'zh-CN'},messages:[],roles:[],
    ...local&&{musicImport:[track]}});
  await page.emulateMedia({reducedMotion:'reduce'});
  if(!local){
    await song(track).click({delay:700});
    await page.locator('[data-music-put="end"]').tap();
  }
  await page.evaluate(()=>globalThis.go('home'));
  const card=page.locator('.desktop-music');
  const saved=()=>page.evaluate(()=>globalThis.localStorage.getItem('xiaoshouji-demo-v1'));
  const before=await saved();
  assert.equal(await page.evaluate(()=>globalThis.playingAudio),undefined);
  assert.ok(await card.getByText('未在播放',{exact:true}).isVisible());
  assert.equal(await card.locator('img:visible,input:visible').count(),0);
  const {x,y,width,height}=await card.locator('.desktop-music-idle-play').boundingBox();
  await page.touchscreen.tap(x+width/2,y+height/2);
  if(local)await page.waitForFunction(url=>globalThis.playingAudio?.src===url&&!globalThis.playingAudio.paused,track.url);
  else await playing(track);
  assert.ok(await card.getByText(track.title,{exact:true}).isVisible());
  assert.ok(await card.locator('#musicSeek').isEnabled());
  assert.equal(await saved(),before);
});

test('Desktop music aligns with the outer icon edges and keeps its size while playing and paused',async t=>{
  const {page,song,playing,tab}=await openMusic(t,true,{settings:{systemLanguage:'en'},messages:[],roles:[]});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.evaluate(()=>globalThis.go('home'));
  const card=page.locator('.desktop-music');
  const geometry=async()=>{
    const sizes=[];
    for(const width of [320,390,430]){
      await page.setViewportSize({width,height:640});
      const layout=await card.evaluate(el=>{
        const icons=globalThis.document.querySelectorAll('.desktop-application-space .desktop-app-icon');
        const rect=el.getBoundingClientRect();
        return [rect.left-icons[0].getBoundingClientRect().left,rect.right-icons[3].getBoundingClientRect().right,
          rect.width,rect.height,icons[0].getBoundingClientRect().top-rect.bottom];
      });
      assert.ok(Math.abs(layout[0])<.6&&Math.abs(layout[1])<.6,'outer icon edges at '+width+': '+layout);
      assert.ok(layout[4]>0);
      sizes.push(layout.slice(2));
    }
    return sizes;
  };
  const idle=await geometry();
  assert.ok(await card.getByText('Not Playing',{exact:true}).isVisible());
  await page.locator('[data-desktop-app="听歌"]').tap();
  await song(daily[0]).tap();await playing(daily[0]);
  await tab('player').tap();
  await page.locator('[data-action="minimizeMusic"]').tap();
  assert.deepEqual(await geometry(),idle);
  await page.evaluate(()=>{
    const audio=globalThis.playingAudio;
    audio.currentTime=63;audio.dispatchEvent(new Event('timeupdate'));
  });
  await card.locator('[data-music="play"]').tap();
  assert.equal(await page.evaluate(()=>globalThis.playingAudio.paused),true);
  assert.ok(await card.getByText(daily[0].title,{exact:true}).isVisible());
  assert.equal(await card.locator('#musicElapsed').innerText(),'1:03');
  assert.ok(await card.locator('#musicSeek').isEnabled());
  assert.ok(await card.locator('#musicVolume').isVisible());
  assert.equal(await card.getByText('Not Playing',{exact:true}).count(),0);
  assert.deepEqual(await geometry(),idle);
  await card.locator('[data-music="play"]').tap();await playing(daily[0]);
  assert.equal(await page.evaluate(()=>globalThis.playingAudio.currentTime),63);
});

test('Desktop music opens on the first tap after an icon swipe but dragging the music float does not open it',async t=>{
  const {page,tab,song,playing}=await openMusic(t,true);
  await page.emulateMedia({reducedMotion:'reduce'});
  await song(daily[0]).click();await playing(daily[0]);
  await page.evaluate(()=>globalThis.go('home'));
  const drag=await musicDrag(page);
  await drag(page.locator('[data-desktop-app]').first(),{dx:0,dy:72},{cancel:true});
  await page.locator('.desktop-music-open').tap({position:{x:42,y:40}});
  assert.equal(await tab('player').count(),1);
  assert.equal(await tab('player').getAttribute('aria-current'),'page');
  await page.locator('[data-action="minimizeMusic"]').tap();
  await page.locator('[data-desktop-page="0"]').tap();
  const float=page.locator('.music-float');
  const start=await float.boundingBox();
  await drag(float,{dx:-85,dy:-50});
  assert.equal(await tab('player').count(),0);
  const end=await float.boundingBox();
  assert.ok(Math.abs(start.x-end.x-85)<2&&Math.abs(start.y-end.y-50)<2);
  // Chromium consumes a tap immediately after a fast touch drag without dispatching a click.
  // Model a separate gesture and verify the drag never opened the player, even on release.
  await page.waitForTimeout(450);
  assert.equal(await tab('player').count(),0);
  await float.tap();
  assert.equal(await tab('player').getAttribute('aria-current'),'page');
  await playing(daily[0]);
});

test('Desktop music shares the audio, queue, seek, volume, artwork, heart and listening partner',async t=>{
  const {page,tab,song,playing}=await openMusic(t,true,{roles:[{id:'a',name:'Listener',permissions:{}}],messages:[]});
  await page.emulateMedia({reducedMotion:'reduce'});
  const likes=[];
  await page.route(sharedCover,route=>route.fulfill({contentType:'image/gif',
    body:Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==','base64')}));
  await page.route(url=>url.pathname===prefix+'like',route=>{
    const params=new URL(route.request().url()).searchParams;
    likes.push([params.get('id'),params.get('liked')]);
    return route.fulfill({json:{liked:params.get('liked')==='true'}});
  });
  await song(daily[0]).click();await playing(daily[0]);
  await tab('player').click();
  await page.locator('[data-music-panel="invite"]').click();
  await page.locator('[data-listen-role]').first().click();
  await page.locator('[data-action="minimizeMusic"]').click();
  const card=page.locator('.desktop-music');
  await card.getByText(daily[0].title,{exact:true}).waitFor();
  assert.equal(await page.locator('.music-float').count(),0);
  await page.locator('[data-desktop-page="0"]').click();
  await page.locator('.music-float').waitFor();
  await page.locator('[data-desktop-page="1"]').click();
  assert.equal(await page.locator('.music-float').count(),0);
  await playing(daily[0]);
  await card.getByText(daily[0].artist,{exact:true}).waitFor();
  assert.equal(await card.locator('.desktop-music-art img').getAttribute('src'),sharedCover);
  await page.evaluate(()=>{
    const audio=globalThis.originalAudio=globalThis.playingAudio;
    audio.currentTime=63;audio.dispatchEvent(new Event('timeupdate'));
  });
  assert.equal(await card.locator('#musicElapsed').innerText(),'1:03');
  assert.equal(await card.locator('#musicDuration').innerText(),'3:00');
  await card.locator('[data-music="play"]').click();
  assert.equal(await page.evaluate(()=>globalThis.originalAudio.paused),true);
  for(const selector of ['#musicSeek','#musicVolume']){
    const box=await card.locator(selector).boundingBox();
    await page.mouse.move(box.x+4,box.y+box.height/2);
    await page.mouse.down();
    await page.mouse.move(box.x+box.width*.8,box.y+box.height/2,{steps:8});
    await page.mouse.up();
    assert.equal(await page.locator('[data-desktop-page="1"]').getAttribute('aria-current'),'page');
    assert.equal(await card.count(),1);
  }
  const [current,volume]=await page.evaluate(()=>[globalThis.playingAudio.currentTime,globalThis.playingAudio.volume]);
  assert.ok(current>135&&current<155&&volume>.75&&volume<.86);
  await card.locator('[data-music="play"]').click();await playing(daily[0]);
  assert.equal(await page.evaluate(()=>globalThis.originalAudio===globalThis.playingAudio),true);
  await card.locator('[data-music-like]').click();
  await card.locator('[data-music-like][aria-pressed=true]').waitFor();
  assert.deepEqual(likes,[[daily[0].originalId,'true']]);
  assert.equal(await card.evaluate(el=>el.getAnimations({subtree:true}).length),0);
  await card.locator('[data-music="next"]').click();await playing(daily[1]);
  await card.getByText(daily[1].title,{exact:true}).waitFor();
  await card.locator('[data-music-like][aria-pressed=false]').waitFor();
  assert.equal(await page.evaluate(()=>globalThis.playingAudio.volume),volume);
  await card.locator('[data-music="prev"]').click();await playing(daily[0]);
  await card.locator('[data-music-like][aria-pressed=true]').waitFor();
  await card.locator('[data-action="restoreMusic"]').click({position:{x:42,y:40}});
  await page.locator('[data-music-leave]').waitFor();
  await page.locator('[data-music-like][aria-pressed=true]').waitFor();
  assert.equal(await tab('player').getAttribute('aria-current'),'page');
  await playing(daily[0]);
});

test('Desktop music clears the cloud track when logout completes after leaving the account tab',async t=>{
  const {page,tab,song,playing}=await openMusic(t,true);
  const gate=Promise.withResolvers();
  t.after(()=>gate.resolve());
  await page.route(url=>url.pathname===prefix+'account/logout',async route=>{
    await gate.promise;
    return route.fulfill({json:{}});
  });
  await song(daily[0]).click();await playing(daily[0]);
  await tab('account').click();
  const pending=page.waitForRequest(req=>new URL(req.url()).pathname===prefix+'account/logout');
  await page.locator('[data-qr-logout]').click();await pending;
  await page.evaluate(()=>globalThis.go('home'));
  const card=page.locator('.desktop-music');
  await card.getByText(daily[0].title,{exact:true}).waitFor();
  gate.resolve();
  await page.waitForFunction(()=>globalThis.playingAudio.paused);
  assert.equal(await card.getByText(daily[0].title,{exact:true}).count(),0);
  assert.ok(await card.locator('[data-music-like]').isDisabled());
  assert.ok(await card.locator('[data-music="play"]').isDisabled());
  assert.ok(await card.getByText(/^(未在播放|Not Playing)$/).isVisible());
  assert.equal(await card.locator('img:visible,input:visible').count(),0);
});

test('Music navigation keeps guest charts, QR sign-in and the signed-in library separate',async t=>{
  const {page,tab,song}=await openMusic(t);
  await song(hot[0]).waitFor();
  const tabs=page.locator('[data-music-tab]');
  assert.deepEqual(await tabs.evaluateAll(nodes=>nodes.map(el=>el.dataset.musicTab)),['home','library','player','search','account']);
  assert.ok(await tabs.evaluateAll(nodes=>nodes.every(el=>el.getAttribute('aria-label')&&!el.innerText.trim())));
  await tab('library').click();
  await page.locator('[data-music-list="recent"]').waitFor();
  assert.equal(await page.getByText(playlist.name).count(),0);
  assert.equal(await page.locator('[data-music-qr]').count(),0);
  await tab('account').click();
  await page.locator('[data-music-qr] img').waitFor();
  await page.locator('[data-qr-logout]').waitFor();
  await tab('library').click();
  await page.getByText(playlist.name,{exact:true}).click();
  await song(daily[0]).waitFor();
  await tab('home').click();
  await song(daily[0]).waitFor();
  await tab('account').click();
  await page.locator('[data-qr-logout]').click();
  await page.locator('[data-qr-logout]').waitFor({state:'hidden'});
  await tab('home').click();
  await song(hot[0]).waitFor();
  assert.equal(await song(daily[0]).count(),0);
});

test('Playing from home preserves the shared session and the avatar leaves without stopping audio',async t=>{
  const {page,tab,song,playing}=await openMusic(t,true);
  await song(daily[0]).click();
  await playing(daily[0]);
  await song(daily[1]).waitFor();
  const mini=page.locator('.music-mini');
  await mini.filter({hasText:daily[0].title}).waitFor();
  assert.equal(await tab('home').getAttribute('aria-current'),'page');
  const bar=await page.locator('.snow-music nav').boundingBox(),card=await mini.boundingBox();
  assert.ok(Math.abs(bar.width-card.width)<1&&Math.abs(bar.x-card.x)<1);
  await tab('search').click();
  await mini.locator('[data-music="play"]').click();
  await page.waitForFunction(()=>globalThis.playingAudio.paused);
  await mini.locator('[data-music="play"]').click();
  await playing(daily[0]);
  await mini.locator('[data-music-panel="queue"]').click();
  const queue=page.locator('dialog.music-panel[open]');
  await queue.getByText(daily[1].title,{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await queue.waitFor({state:'hidden'});
  await tab('player').click();
  await page.locator('[data-music-panel="invite"]').click();
  await page.locator('[data-listen-role]').first().click();
  const partner=page.locator('[data-music-leave]');
  await partner.waitFor();
  await tab('home').click();
  await song(daily[1]).click();
  await playing(daily[1]);
  await mini.filter({hasText:daily[1].title}).waitFor();
  await tab('player').click();
  await partner.click();
  await page.locator('[data-music-panel="invite"]').waitFor();
  await playing(daily[1]);
  await page.locator('[data-music="next"]').click();
  await playing(daily[2]);
});

test('Long-press queues a song without playing it and recent history stays local to one account',async t=>{
  const {page,open,tab,song,playing}=await openMusic(t,true);
  await song(daily[0]).click();
  await playing(daily[0]);
  await tab('search').click();
  const field=page.locator('[data-music-search] input');
  await field.fill('Song');
  await field.press('Enter');
  await song(search[2]).click({delay:700});
  for(const action of ['now','next','end'])await page.locator('[data-music-put="'+action+'"]').waitFor();
  await page.locator('[data-music-put="next"]').click();
  await playing(daily[0]);
  await tab('player').click();
  await page.locator('[data-music="next"]').click();
  await playing(search[2]);
  await open();
  await tab('library').click();
  await page.locator('[data-music-list="recent"]').click();
  await song(search[2]).waitFor();
  const recent=await page.locator('[data-music-song]').allTextContents();
  assert.equal(recent.length,2);
  assert.ok(recent[0].includes(search[2].title)&&recent[1].includes(daily[0].title));
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(globalThis.localStorage)),/\/music\/media\//);
  await open('22222222-2222-4222-8222-222222222222');
  await tab('library').click();
  await page.locator('[data-music-list="recent"]').click();
  assert.equal(await page.locator('[data-music-song]').count(),0);
});

test('Home opens featured playlists and artists, retries a failed page, then library opens liked songs',async t=>{
  const {page,tab,song}=await openMusic(t,true);
  const artist=tracks('Artist',71),liked=tracks('Liked',81);
  const offsets=[];
  await page.route(url=>url.pathname===prefix+'artist'&&url.searchParams.get('id')==='503',route=>{
    const offset=new URL(route.request().url()).searchParams.get('offset');
    offsets.push(offset);
    if(offsets.length===2)return route.fulfill({status:503,json:{error:'unavailable'}});
    return route.fulfill({json:{tracks:offset==='0'?artist:hot,more:offset==='0'}});
  });
  await page.route(url=>url.pathname===prefix+'liked-tracks'&&url.searchParams.get('offset')==='0',
    route=>route.fulfill({json:{tracks:liked,more:false}}));
  await page.locator('[data-music-collection="featured"]').click();
  await song(hot[0]).waitFor();
  const back=page.locator('[data-music-back]');
  await back.click();
  await page.locator('[data-music-collection="artists"]').click();
  await song(artist[0]).waitFor();
  await page.locator('[data-music-fetch="artist?id=503"]').click();
  await page.locator('[role="status"] [data-music-fetch="artist?id=503"]').click();
  await song(hot[0]).waitFor();
  assert.deepEqual(offsets,['0','30','30']);
  assert.equal(await page.locator('[data-music-song]').count(),artist.length+hot.length);
  await back.click();
  await tab('library').click();
  await page.locator('[data-music-list="liked-tracks"]').click();
  await song(liked[0]).waitFor();
  assert.equal(await song(hot[0]).count(),0);
});

async function playlistPages(page,pages){
  const offsets=[];
  await page.route(url=>url.pathname===prefix+'tracks'&&url.searchParams.get('id')==='502',async route=>{
    const offset=Number(new URL(route.request().url()).searchParams.get('offset'));
    offsets.push(offset);
    const index=offset/30;
    return route.fulfill({json:{tracks:await pages[index]||[],more:index+1<pages.length}});
  });
  await page.locator('[data-music-collection="featured"]').click();
  return offsets;
}

test('Empty playlist pages before and between songs do not hide later tracks or request past the end',async t=>{
  const {page,song}=await openMusic(t,true);
  const offsets=await playlistPages(page,[[],[daily[0]],[],[daily[1]],[]]);
  await song(daily[0]).or(page.getByText(/No songs yet|暂无歌曲/)).waitFor();
  assert.deepEqual(offsets,[0,30]);
  const load=page.locator('[data-music-fetch="tracks?id=502"]');
  await load.click();
  await page.locator('.stage .empty').waitFor({state:'detached'});
  assert.deepEqual(offsets,[0,30,60,90]);
  await song(daily[1]).waitFor();
  await load.click();
  await page.locator('.stage .empty').waitFor({state:'detached'});
  assert.deepEqual(offsets,[0,30,60,90,120]);
  assert.equal(await load.count(),0);
  assert.deepEqual(await page.locator('[data-music-song] b').allTextContents(),daily.slice(0,2).map(t=>t.title));
});

test('Empty playlist pages have bounded automatic reads and can resume from both list and queue',async t=>{
  const {page,song,playing}=await openMusic(t,true);
  const offsets=await playlistPages(page,[[],[],[],[daily[0]],[],[],[],[],[daily[1]]]);
  const load=page.locator('[data-music-fetch="tracks?id=502"]');
  await load.or(page.getByText(/No songs yet|暂无歌曲/)).waitFor();
  assert.deepEqual(offsets,[0,30,60]);
  await load.click();
  await song(daily[0]).click();
  await playing(daily[0]);
  const next=page.locator('.music-mini [data-music="next"]');
  await next.click();
  await page.locator('.snow-music>.note:not(:empty)').waitFor();
  assert.deepEqual(offsets,[0,30,60,90,120,150,180]);
  await playing(daily[0]);
  await next.click();
  await playing(daily[1]);
  assert.deepEqual(offsets,[0,30,60,90,120,150,180,210,240]);
  await page.locator('[data-music-panel="queue"]').click();
  assert.deepEqual(await page.locator('[data-library-track] b').allTextContents(),daily.slice(0,2).map(t=>t.title));
});

test('Empty playlist pages do not restart playback before a later song and a genuine last page',async t=>{
  const {page,song,playing}=await openMusic(t,true);
  const offsets=await playlistPages(page,[[daily[0]],[],[daily[1]],[]]);
  await song(daily[0]).click();
  await playing(daily[0]);
  const next=page.locator('.music-mini [data-music="next"]');
  const request=page.waitForRequest(req=>new URL(req.url()).pathname===prefix+'netease-audio');
  await next.click();
  assert.equal(new URL((await request).url()).searchParams.get('id'),daily[1].originalId);
  await playing(daily[1]);
  await next.click();
  await playing(daily[0]);
  assert.deepEqual(offsets,[0,30,60,90]);
});

test('Empty playlist pages arriving after logout never advance the previous queue',async t=>{
  const {page,tab,song,playing}=await openMusic(t,true);
  const delayed=Promise.withResolvers();
  t.after(()=>delayed.resolve([]));
  const offsets=await playlistPages(page,[[daily[0]],delayed.promise,[daily[1]]]);
  await song(daily[0]).click();
  await playing(daily[0]);
  const pending=page.waitForRequest(req=>new URL(req.url()).pathname===prefix+'tracks');
  await page.locator('.music-mini [data-music="next"]').click();
  const request=await pending;
  await tab('account').click();
  await page.locator('[data-qr-logout]').click();
  await page.locator('[data-qr-logout]').waitFor({state:'hidden'});
  delayed.resolve([]);
  await (await request.response()).finished();
  await tab('home').click();
  await song(hot[0]).waitFor();
  assert.deepEqual(offsets,[0,30]);
  assert.equal(await page.locator('.music-mini').count(),0);
  assert.ok(await page.evaluate(()=>globalThis.playingAudio.paused));
});

test('End of a playlist page fetches the next page before a manually appended song',async t=>{
  const {page,tab,song,playing}=await openMusic(t,true);
  const first=Array.from({length:30},(_,i)=>({...daily[0],title:'First '+(i+1),originalId:String(100+i)}));
  const last=tracks('Last',201)[0],offsets=[];
  await page.route(url=>url.pathname===prefix+'tracks'&&url.searchParams.get('id')==='502',route=>{
    const offset=new URL(route.request().url()).searchParams.get('offset');
    offsets.push(offset);
    return route.fulfill({json:{tracks:offset==='0'?first:[last],more:offset==='0'}});
  });
  await page.locator('[data-music-collection="featured"]').click();
  await song(first.at(-1)).click();
  await playing(first.at(-1));
  await tab('search').click();
  await song(hot[0]).click({delay:700});
  await page.locator('[data-music-put="end"]').click();
  await page.locator('dialog.music-panel[open]').waitFor({state:'hidden'});
  await playing(first.at(-1));
  assert.deepEqual(offsets,['0']);
  const finish=()=>page.evaluate(()=>{
    const audio=globalThis.playingAudio;
    audio.currentTime=audio.duration;audio.ended=true;audio.paused=true;
    audio.dispatchEvent(new Event('ended'));
  });
  await finish();
  await playing(last);
  await page.locator('[data-music-panel="queue"]').click();
  const titles=await page.locator('[data-library-track] b').allTextContents();
  assert.deepEqual(titles,[...first,last,hot[0]].map(track=>track.title));
  await page.keyboard.press('Escape');
  await page.locator('dialog.music-panel[open]').waitFor({state:'hidden'});
  await finish();
  await playing(hot[0]);
  assert.deepEqual(offsets,['0','30']);
});

test('A late playlist response after logout cannot restore old songs or playback for the next login',async t=>{
  const {page,tab,song,playing}=await openMusic(t,true);
  const delayed=Promise.withResolvers(),fresh=tracks('New account',301);
  t.after(()=>delayed.resolve());
  const next={...playlist,name:'Replacement Collection'};
  let lists=0,loads=0;
  await page.route(url=>url.pathname===prefix+'playlists',route=>
    route.fulfill({json:{created:[++lists===1?playlist:next],collected:[]}}));
  // Both accounts can have a playlist with the same id. Never reuse the previous response.
  const details=url=>url.pathname===prefix+'tracks'&&url.searchParams.get('id')===playlist.id;
  await page.route(details,async route=>{
    const old=++loads===1;
    if(old)await delayed.promise;
    return route.fulfill({json:{tracks:old?daily:fresh,more:false}});
  });
  await song(daily[0]).click();
  await playing(daily[0]);
  await tab('library').click();
  const pending=page.waitForRequest(req=>details(new URL(req.url())));
  await page.getByText(playlist.name,{exact:true}).click();
  const request=await pending;
  await tab('account').click();
  await page.locator('[data-qr-logout]').click();
  await page.locator('[data-qr-logout]').waitFor({state:'hidden'});
  await tab('library').click();
  const login=page.locator('[data-music-login]');
  await login.waitFor();
  delayed.resolve();
  await (await request.response()).finished();
  assert.ok(await page.evaluate(()=>globalThis.playingAudio.paused));
  assert.equal(await page.getByText(playlist.name,{exact:true}).count(),0);
  assert.equal(await page.getByText(daily[0].title,{exact:true}).count(),0);
  await login.click();
  await page.getByText(next.name,{exact:true}).click();
  await song(fresh[0]).waitFor();
  assert.equal(loads,2);
  assert.equal(await song(daily[0]).count(),0);
  await tab('player').click();
  await page.locator('[data-music-panel="queue"]').click();
  const queue=page.locator('dialog.music-panel[open]');
  await queue.waitFor();
  assert.equal(await queue.getByText(daily[0].title,{exact:true}).count(),0);
  assert.ok(await page.evaluate(()=>globalThis.playingAudio.paused));
});

test('Reopening Music from the desktop reuses the home feed and its scroll position while audio continues',async t=>{
  const {page,tab,song,playing}=await openMusic(t,true);
  await song(daily[0]).click();
  await playing(daily[0]);
  await page.locator('[data-music-collection="artists"]').waitFor();
  const stage=page.locator('.snow-music .stage');
  await page.addStyleTag({content:'.snow-music .stage{max-height:320px}'});
  const y=await stage.evaluate(el=>{el.scrollTop=160;return el.scrollTop;});
  assert.ok(y>0);
  const requests=[];
  page.on('request',r=>{const op=new URL(r.url()).pathname.slice(prefix.length);if(['daily','hot','featured','artists'].includes(op))requests.push(op);});
  await page.goBack();
  await page.locator('[data-desktop-app="听歌"]').click();
  assert.equal(await tab('home').getAttribute('aria-current'),'page');
  assert.equal(await song(daily[0]).count(),1);
  assert.equal(await stage.evaluate(el=>el.scrollTop),y);
  await playing(daily[0]);
  assert.deepEqual(requests,[]);
});

test('Restoring the player preserves the paged collection and its Back path',async t=>{
  const {page,song,playing}=await openMusic(t,true);
  const first=Array.from({length:30},(_,i)=>({...hot[0],title:'Page one '+(i+1),originalId:String(i+1)}));
  const offsets=await playlistPages(page,[first,search]);
  await page.locator('[data-music-fetch="tracks?id=502"]').click();
  await song(search[1]).click();
  await playing(search[1]);
  const stage=page.locator('.snow-music .stage');
  const y=await stage.evaluate(el=>el.scrollTop);
  assert.ok(y>0);
  await page.locator('[data-music-expand]').click();
  await page.locator('[data-action="minimizeMusic"]').click();
  await page.locator('[data-action="restoreMusic"]').click();
  await page.locator('#musicPlay').waitFor();
  await page.locator('[data-music-back]').click();
  assert.equal(await song(search[1]).count(),1);
  assert.equal(await stage.evaluate(el=>el.scrollTop),y);
  assert.deepEqual(offsets,[0,30]);
  await page.goBack();
  await page.locator('[data-music-collection="featured"]').waitFor();
  await playing(search[1]);
});

test('Reopening Music restores the search draft and the last submitted results without a new search',async t=>{
  const {page,tab,song}=await openMusic(t,true);
  const queries=[];
  page.on('request',r=>{const url=new URL(r.url());if(url.pathname===prefix+'search')queries.push(url.searchParams.get('q'));});
  await tab('search').click();
  const input=page.locator('[data-music-search] input');
  await input.fill('Song');
  await input.press('Enter');
  await song(search[1]).waitFor();
  await input.fill('New draft');
  await page.evaluate(()=>globalThis.go('home'));
  await page.locator('[data-desktop-app="听歌"]').click();
  assert.equal(await tab('search').getAttribute('aria-current'),'page');
  assert.equal(await input.inputValue(),'New draft');
  assert.equal(await song(search[1]).count(),1);
  assert.deepEqual(queries,['Song']);
});

test('Opening shared listening from chat returns to that chat even with a minimized playlist',async t=>{
  const {page,song,playing}=await openMusic(t,true,{roles:[{id:'a',name:'Synthetic Listener',permissions:{}}],messages:[]});
  await page.locator('[data-music-collection="featured"]').click();
  await song(hot[0]).click();
  await playing(hot[0]);
  await page.locator('[data-music-expand]').click();
  await page.locator('[data-action="minimizeMusic"]').click();
  await page.evaluate(()=>globalThis.go('chat','a'));
  await page.locator('[data-action="extras"]').click();
  await page.locator('[data-extra="一起听歌"]').click();
  await page.locator('#musicPlay').waitFor();
  await page.goBack();
  assert.equal(await page.locator('#thread').count(),1);
  await playing(hot[0]);
});

test('Restoring the shared player keeps the next playlist page',async t=>{
  const {page,tab,song,playing}=await openMusic(t,true);
  const late=tracks('Later',101);
  const firstPage=Array.from({length:30},(_,i)=>({...hot[0],title:'Page one '+(i+1),originalId:String(i+1)}));
  await page.route(url=>url.pathname===prefix+'tracks',route=>{
    const first=new URL(route.request().url()).searchParams.get('offset')==='0';
    return route.fulfill({json:{tracks:first?firstPage:late,more:first}});
  });
  await page.locator('[data-music-collection="featured"]').click();
  await song(firstPage[29]).click();
  await playing(firstPage[29]);
  await tab('player').click();
  await page.locator('[data-action="minimizeMusic"]').click();
  await page.locator('[data-action="restoreMusic"]').click();
  await page.locator('#musicPlay').waitFor();
  await page.locator('[data-music="next"]').click();
  await playing(late[0]);
});

test('An expired grant offers sign-in while other home modules stay available',async t=>{
  const {page,tab,song}=await openMusic(t,true);
  await song(daily[0]).waitFor();
  await page.route('**/music/playlists',route=>route.fulfill({status:502,json:{error:{code:'music_login_required'}}}));
  await tab('library').click();
  await page.locator('[data-music-login]').waitFor();
  assert.doesNotMatch(await page.locator('.snow-music').innerText(),/music_login_required/);
  await page.locator('[data-music-login]').click();
  await page.locator('[data-music-qr] img').waitFor();
  await tab('home').click();
  await page.locator('[data-music-collection="featured"]').first().waitFor();
});

test('Reduced motion removes navigation and playback animations, and the queue can be dragged closed',async t=>{
  const {page,tab,song,playing}=await openMusic(t,true);
  await page.emulateMedia({reducedMotion:'reduce'});
  await song(daily[0]).click();
  await playing(daily[0]);
  await tab('library').click();
  assert.equal(await page.locator('.snow-music').evaluate(el=>el.getAnimations({subtree:true}).length),0);
  await page.locator('.music-mini [data-music-panel="queue"]').click();
  const handle=page.locator('dialog.music-panel .sheet-handle');
  const box=await handle.boundingBox();
  assert.ok(box);
  const x=box.x+box.width/2,y=box.y+box.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x,y+90,{steps:6});
  await page.mouse.up();
  await handle.waitFor({state:'hidden'});
  await playing(daily[0]);
});

test('A delayed likes lookup cannot submit a heart under a replacement login',async t=>{
  const {page,tab,song,playing}=await openMusic(t,true);
  const gate=Promise.withResolvers();
  t.after(()=>gate.resolve());
  let writes=0;
  await page.route(url=>url.pathname===prefix+'like',route=>{
    writes++;
    return route.fulfill({json:{liked:true}});
  });
  await page.route(url=>url.pathname===prefix+'likes',async route=>{
    await gate.promise;
    return route.fulfill({json:{ids:[]}});
  });
  await song(daily[0]).click();
  await playing(daily[0]);
  const pending=page.waitForRequest(req=>new URL(req.url()).pathname===prefix+'likes');
  await tab('player').click();
  const lookup=await pending;
  await page.locator('[data-music-like]').click();
  await tab('account').click();
  await page.locator('[data-qr-logout]').click();
  await page.locator('[data-qr-login]').click();
  await page.locator('[data-qr-logout]').waitFor();
  gate.resolve();
  await (await lookup.response()).finished();
  await tab('library').click();
  await page.getByText(playlist.name,{exact:true}).waitFor();
  assert.equal(writes,0);
});

const oldInvite={title:'Legacy invitation',artist:'Original artist',originalId:'701'};
const selectedComment={author:'Sky',text:'First line <b>with literal markup</b>.\n'+'山间的风和远处的灯光。'.repeat(18)+'Last line.',likes:19};
const replyText='Synthetic private reply';

async function openSharing(t,invite=oldInvite){
  const roles=['Alex','River'].map((name,i)=>({id:i?'b':'a',name,nickname:name,permissions:{}}));
  const messages=[{id:'old',author:'char',role:'a',text:'Previous invitation',createdAt:Date.now()-60000,listenInvite:invite}];
  const {page,...music}=await openMusic(t,true,{roles,messages,settings:{behavior4:false}});
  const requests=[];
  await page.route(url=>url.pathname==='/api/v1/b2/private-chat',route=>{
    const body=route.request().postDataJSON();
    requests.push(body);
    const result={turnId:body.turnId,attemptId:body.attemptId,requestId:'test-reply',reply:{bubbles:[replyText]}};
    return route.fulfill({contentType:'text/event-stream',body:'event: done\ndata: '+JSON.stringify(result)+'\n\n'});
  });
  await page.route(url=>url.pathname===prefix+'comments',route=>route.fulfill({json:{comments:[
    {author:'Lake',text:'Unselected comment',likes:24},selectedComment
  ]}}));
  const dialog=page.locator('dialog[data-music-share]');
  const choose=id=>dialog.locator('[data-share-recipient="'+id+'"]').click();
  const saved=()=>page.evaluate(()=>JSON.parse(globalThis.localStorage.getItem('xiaoshouji-demo-v1')).messages);
  const send=async(id,note)=>{
    if(note)await dialog.locator('textarea').fill(note);
    await Promise.all([
      page.waitForRequest(req=>new URL(req.url()).pathname==='/api/v1/b2/private-chat'),
      dialog.locator('[data-share-send]').click()
    ]);
    const open=page.locator('[data-share-open="'+id+'"]');
    await open.waitFor();
    assert.equal(await dialog.isVisible(),false);
    assert.ok(await page.locator('[data-music-tab][aria-current="page"]').isVisible());
    await open.click();
    const thread=page.locator('#thread');
    await thread.getByText(replyText,{exact:true}).waitFor();
    const rows=await saved(),shares=rows.filter(row=>row.musicShare);
    assert.equal(requests.length,1);
    assert.equal(requests[0].input.persona.name,roles.find(r=>r.id===id).name);
    assert.equal(shares.length,1);
    assert.equal(shares[0].role,id);
    assert.equal(shares[0].author,'user');
    assert.equal(shares[0].musicShare.note,note);
    assert.equal(rows.filter(row=>row.role===id&&row.author==='char'&&row.text===replyText).length,1);
    const text=requests[0].input.current.text;
    assert.equal(text,shares[0].text,'private memory verifies current input against the saved message');
    assert.ok(text.includes(shares[0].musicShare.song.title));
    if(note)assert.ok(text.includes(note));
    assert.doesNotMatch(JSON.stringify(requests[0]),/\/music\/media\/|synthetic-cover|music\.126\.net/);
    return {share:shares[0].musicShare,card:thread.locator('.music-share-card').filter({hasText:shares[0].musicShare.song.title}),text};
  };
  return {page,...music,dialog,choose,send,saved,requests};
}

test('Sharing a song sends one private reply, keeps playback and preserves old invitation permissions',async t=>{
  const {page,song,playing,choose,send,requests}=await openSharing(t);
  await song(daily[0]).click();
  await playing(daily[0]);
  await song(daily[1]).click({delay:700});
  await page.locator('[data-share-song]').click();
  await choose('a');
  const {card,share}=await send('a','这首歌送给你。');
  assert.equal(share.song.originalId,daily[1].originalId);
  assert.equal(share.song.artist,daily[1].artist);
  assert.equal(share.song.cover,sharedCover);
  assert.equal(share.comment,undefined);
  await playing(daily[0]);
  await card.getByText(daily[1].title,{exact:true}).waitFor();
  await card.locator('[data-music-card-play]').click();
  await playing(daily[1]);
  assert.ok(await page.locator('#thread').isVisible());
  await page.locator('#thread').getByText(oldInvite.title).first().waitFor();
  const invitation=page.locator('[data-listen-card]');
  await invitation.click();
  await page.waitForFunction(()=>!globalThis.document.querySelector('[data-listen-card]')?.disabled);
  assert.ok(await page.locator('#thread').isVisible());
  await playing(daily[1]);
  assert.equal(requests.length,1);
});

test('Sharing one comment preselects the listening partner, allows changing recipient and folds long text',async t=>{
  const {page,tab,song,playing,dialog,choose,send}=await openSharing(t);
  await song(daily[0]).click();
  await playing(daily[0]);
  await tab('player').click();
  await page.locator('[data-music-panel="invite"]').click();
  await page.locator('[data-listen-role="a"]').click();
  await page.locator('[data-music-leave]').waitFor();
  await page.locator('[data-music-panel="comments"]').click();
  const comments=page.locator('[data-share-comment]');
  await comments.nth(1).click();
  await dialog.locator('[data-share-change]').waitFor();
  assert.match(await dialog.innerText(),/Alex/);
  const note='读到这条就想到你。';
  await dialog.locator('textarea').fill(note);
  await dialog.locator('[data-share-change]').click();
  await choose('b');
  assert.equal(await dialog.locator('textarea').inputValue(),note);
  const {share,card,text}=await send('b',note);
  assert.equal(share.song.originalId,daily[0].originalId);
  assert.deepEqual(share.comment,{author:selectedComment.author,text:selectedComment.text});
  assert.ok(text.includes(selectedComment.author)&&text.includes(selectedComment.text));
  assert.doesNotMatch(text,/Unselected comment/);
  assert.match(await card.locator('.music-card-by').innerText(),/Sky/);
  const fold=card.locator('[data-music-card-fold]'),copy=card.locator('.music-card-copy');
  const settled=()=>copy.evaluate(el=>Promise.all(el.getAnimations().map(async animation=>{await animation.finished;})));
  await fold.waitFor();
  const collapsed=(await copy.boundingBox()).height;
  await fold.click();
  await settled();
  assert.equal(await fold.getAttribute('aria-expanded'),'true');
  assert.ok((await copy.boundingBox()).height>collapsed);
  assert.ok((await copy.textContent()).includes(selectedComment.text));
  assert.equal(await copy.locator('b').count(),0);
  await fold.click();
  await settled();
  assert.equal(await fold.getAttribute('aria-expanded'),'false');
  assert.equal((await copy.boundingBox()).height,collapsed);
  await playing(daily[0]);
});

test('Cancelling a music share leaves no message, playback or reply behind',async t=>{
  const {page,song,dialog,choose,saved,requests}=await openSharing(t);
  await song(daily[0]).click({delay:700});
  await page.locator('[data-share-song]').click();
  await choose('a');
  await dialog.locator('textarea').fill('Unsent draft');
  await page.keyboard.press('Escape');
  const discard=page.locator('dialog[data-phone-question=confirm][open]');
  await discard.locator('[value=cancel]').click();
  assert.equal(await dialog.locator('textarea').inputValue(),'Unsent draft');
  await page.keyboard.press('Escape');
  await discard.locator('[value=accept]').click();
  await dialog.waitFor({state:'hidden'});
  assert.equal((await saved()).filter(m=>m.musicShare).length,0);
  assert.equal(requests.length,0);
  assert.equal(await page.evaluate(()=>Boolean(globalThis.playingAudio)),false);
  await song(daily[0]).waitFor();
});

test('Sharing a song without a note starts a reply and never autoplays the card',async t=>{
  const {page,song,choose,send}=await openSharing(t);
  await page.evaluate(()=>globalThis.dispatchEvent(new Event('online')));
  await song(daily[2]).click({delay:700});
  await page.locator('[data-share-song]').click();
  await choose('b');
  const {share,card,text}=await send('b','');
  assert.equal(share.song.originalId,daily[2].originalId);
  assert.doesNotMatch(text,/User note:/);
  await card.locator('[data-music-card-play]').waitFor();
  assert.equal(await page.evaluate(()=>Boolean(globalThis.playingAudio)),false);
});

test('A music share can reply to another role without changing the visible memory channel',async t=>{
  const bindings=[];
  const roles=[{id:'demo',name:'Alex'},{id:'b',name:'River'}];
  const {page,song}=await openMusic(t,true,{roles,settings:{behavior4:false}},bindings);
  const reply=page.waitForRequest(req=>new URL(req.url()).pathname==='/api/v1/b2/private-chat');
  await page.route(url=>url.pathname==='/api/v1/b2/private-chat',route=>{
    const {turnId,attemptId}=route.request().postDataJSON();
    const result={turnId,attemptId,requestId:'reply',reply:{bubbles:[replyText]}};
    return route.fulfill({contentType:'text/event-stream',body:'event: done\ndata: '+JSON.stringify(result)+'\n\n'});
  });
  await song(daily[0]).click({delay:700});
  await page.locator('[data-share-song]').click();
  await page.locator('[data-share-recipient="b"]').click();
  await page.locator('[data-share-send]').click();
  const body=(await reply).postDataJSON();
  assert.equal(body.memory?.binding,'synthetic-b');
  assert.notEqual(body.memory.channel,bindings.find(b=>b.role==='demo').channel);
  await page.waitForFunction(value=>JSON.parse(globalThis.localStorage.getItem('xiaoshouji-demo-v1')).messages
    .some(m=>m.role==='b'&&m.author==='char'&&m.text===value),replyText);
  assert.ok(await page.locator('[data-music-tab="home"]').isVisible());
});

test('A reply redrawing the same chat keeps the requested music card playing once its audio arrives',async t=>{
  const {page,song,playing,choose,dialog,requests}=await openSharing(t);
  const reply=Promise.withResolvers(),audio=Promise.withResolvers();
  t.after(()=>{reply.resolve();audio.resolve();});
  const chatURL=url=>url.pathname==='/api/v1/b2/private-chat';
  const audioURL=url=>url.pathname===prefix+'netease-audio'&&url.searchParams.get('id')===daily[1].originalId;
  // Delay the existing synthetic handlers independently so the reply redraws the card mid-request.
  await page.route(chatURL,async route=>{await reply.promise;await route.fallback();});
  await page.route(audioURL,async route=>{await audio.promise;await route.fallback();});
  await song(daily[1]).click({delay:700});
  await page.locator('[data-share-song]').click();
  await choose('b');
  await Promise.all([
    page.waitForRequest(req=>chatURL(new URL(req.url()))),
    dialog.locator('[data-share-send]').click()
  ]);
  await page.locator('[data-share-open="b"]').click();
  const thread=page.locator('#thread');
  const card=thread.locator('.music-share-card').filter({hasText:daily[1].title});
  await Promise.all([
    page.waitForRequest(req=>audioURL(new URL(req.url()))),
    card.locator('[data-music-card-play]').click()
  ]);
  reply.resolve();
  await thread.getByText(replyText,{exact:true}).waitFor();
  assert.equal(requests.length,1);
  assert.equal(await page.evaluate(()=>Boolean(globalThis.playingAudio)),false);
  audio.resolve();
  await playing(daily[1]);
  await card.locator('[data-music-card-play][aria-pressed="true"]').waitFor();
  assert.equal(await card.locator('[data-music-card-play]').isEnabled(),true);
});

test('Switching songs in chat re-enables the previous invitation without leaving the listening partner',async t=>{
  const {page,tab,song,playing,dialog,send}=await openSharing(t,daily[0]);
  await song(daily[0]).click();
  await playing(daily[0]);
  await tab('player').click();
  await page.locator('[data-music-panel="invite"]').click();
  await page.locator('[data-listen-role="a"]').click();
  await page.locator('[data-music-leave]').waitFor();
  await tab('home').click();
  await song(daily[1]).click({delay:700});
  await page.locator('[data-share-song]').click();
  await dialog.locator('[data-share-change]').waitFor();
  const {card}=await send('a','');
  const invitation=page.locator('#thread .music-share-card').filter({hasText:daily[0].title});
  const join=invitation.locator('[data-listen-card]');
  await join.waitFor();
  assert.equal(await join.isDisabled(),true);
  assert.match(await invitation.locator('.music-card-tag').innerText(),/Alex/);
  await card.locator('[data-music-card-play]').click();
  await playing(daily[1]);
  await card.locator('[data-music-card-play][aria-pressed="true"]').waitFor();
  assert.equal(await join.isEnabled(),true);
  assert.doesNotMatch(await invitation.locator('.music-card-tag').innerText(),/Alex/);
  await page.locator('[data-action="restoreMusic"]').click();
  await page.locator('[data-music-leave][aria-label*="Alex"]').waitFor();
  await playing(daily[1]);
});

async function musicDrag(page){
  const touch=await page.context().newCDPSession(page);
  const dispatch=(type,point)=>touch.send('Input.dispatchTouchEvent',{type,touchPoints:point?[point]:[]});
  const center=async locator=>{
    const box=await locator.boundingBox();
    return {x:box.x+box.width/2,y:box.y+box.height/2};
  };
  return async(from,to,{cancel=false,held}={})=>{
    await from.tap({trial:true});
    const start=await center(from);
    const end=to.boundingBox?await center(to):{x:start.x+to.dx,y:start.y+(to.dy||0)};
    await dispatch('touchStart',start);
    for(let step=1;step<=6;step++){
      await dispatch('touchMove',{x:start.x+(end.x-start.x)*step/6,y:start.y+(end.y-start.y)*step/6});
      if(step===3&&held)await held(start,end);
    }
    await dispatch(cancel?'touchCancel':'touchEnd');
  };
}

test('Mini player swipes skip forward and back without opening the player or leaving the current tab',async t=>{
  const {page,tab,song,playing}=await openMusic(t,true);
  const drag=await musicDrag(page),mini=page.locator('.music-mini [data-music-expand]');
  await song(daily[1]).click();
  await playing(daily[1]);
  await tab('search').tap();
  await page.locator('[data-music-search]').waitFor();
  await drag(mini,{dx:-90});
  await playing(daily[2]);
  await mini.filter({hasText:daily[2].title}).waitFor();
  assert.equal(await tab('search').getAttribute('aria-current'),'page');
  await drag(mini,{dx:90});
  await playing(daily[1]);
  await mini.filter({hasText:daily[1].title}).waitFor();
  assert.equal(await tab('search').getAttribute('aria-current'),'page');
  assert.ok(await page.locator('[data-music-search]').isVisible());
});

test('Vertical motion and touch cancellation never skip songs, and tapping the mini still opens the player',async t=>{
  const {page,tab,song,playing}=await openMusic(t,true);
  const drag=await musicDrag(page),mini=page.locator('.music-mini [data-music-expand]');
  const audio=[];
  page.on('request',req=>{
    const url=new URL(req.url());
    if(url.pathname===prefix+'netease-audio')audio.push(url.searchParams.get('id'));
  });
  await song(daily[1]).click();
  await playing(daily[1]);
  await drag(mini,{dx:8,dy:-80});
  assert.equal(await tab('home').getAttribute('aria-current'),'page');
  await drag(mini,{dx:-90},{cancel:true});
  assert.equal(await tab('home').getAttribute('aria-current'),'page');
  await mini.tap();
  await page.locator('[data-music-tab="player"][aria-current="page"]').waitFor();
  await playing(daily[1]);
  assert.deepEqual(audio,[daily[1].originalId]);
});

test('The home selector and bottom navigation follow a touch drag and commit on release without triggering back',async t=>{
  const {page,tab,song}=await openMusic(t,true);
  const drag=await musicDrag(page);
  await song(daily[0]).waitFor();
  await page.locator('[data-music-collection="artists"]').waitFor();
  const section=index=>page.locator('.segments [data-music-section="'+index+'"]');
  const follows=(selector,previous)=>async(start,end)=>{
    await page.waitForFunction(({selector,left,right})=>{
      const rect=globalThis.document.querySelector(selector)?.getBoundingClientRect();
      if(!rect)return false;
      const center=rect.x+rect.width/2;
      return center>left+10&&center<right-10;
    },{selector,left:start.x,right:end.x});
    assert.ok(await previous.isVisible());
  };
  await drag(section(0),section(2),{held:follows('.segments .cursor',song(daily[0]))});
  await page.locator('.segments [data-music-section="2"][aria-pressed="true"]').waitFor();
  assert.equal(await tab('home').getAttribute('aria-current'),'page');
  assert.equal(await song(daily[0]).count(),0);
  await drag(tab('home'),tab('search'),{held:follows('.links .cursor',section(2))});
  await page.locator('[data-music-search]').waitFor();
  assert.equal(await tab('search').getAttribute('aria-current'),'page');
  await drag(tab('search'),tab('library'));
  await page.locator('[data-music-list="recent"]').waitFor();
  assert.equal(await tab('library').getAttribute('aria-current'),'page');
});

test('A retained built-in music view follows the current interface language',async t=>{
  const {page,tab}=await openMusic(t,true);
  await tab('library').click();
  await page.locator('[data-music-list="recent"]').click();
  const title=page.locator('.snow-music .heading h1');
  const before=await title.innerText();
  assert.match(before,/^(最近播放|Recently played)$/);
  await page.evaluate(()=>globalThis.go('language'));
  await page.locator('[data-setting=systemLanguage]').selectOption(before==='最近播放'?'en':'zh-CN');
  await page.evaluate(()=>globalThis.go('听歌'));
  assert.equal(await title.innerText(),before==='最近播放'?'Recently played':'最近播放');
});
