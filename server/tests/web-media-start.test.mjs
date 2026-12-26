import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

// Real IndexedDB and page adapter, isolated from any device, server or model.
async function fixture(t) {
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  const origin='https://phone.example/';
  await page.route('**/*',route=>route.request().url()===origin
    ?route.fulfill({contentType:'text/html',body:'<meta name="snow-account" content="synthetic">'})
    :route.abort());
  await page.goto(origin);
  const boot=async()=>{
    await page.addScriptTag({path:fileURLToPath(new URL('../../ai/sqlite-page.js',import.meta.url))});
    await page.evaluate(async()=>{
      const name='snow.media.v1.synthetic',ids=['a','b','c'].map(letter=>letter.repeat(64));
      const roles=['alpha','beta'].map(id=>({id,profile:{id}}));
      const couples=Object.fromEntries(roles.map(({id},i)=>[id,{keepsakes:{m:{by:'user',photo:'snow-phone-media:'+ids[i]}}}]));
      const collections={diary:[],'daily-attempt':[],'habit-wakeup':[],'desktop-note':[],
        'relationship-date':[],'desktop-note-plan':[],'habit-checkin':[]};
      const downloads=[],writes=[];
      const transaction=globalThis.IDBDatabase.prototype.transaction;
      globalThis.IDBDatabase.prototype.transaction=function(store,mode,...args){
        if(mode==='readwrite')writes.push(this.name);
        return transaction.call(this,store,mode,...args);
      };
      let sequence=0;
      globalThis.phoneEnglishFont=()=> 'roboto';
      globalThis.SnowPhoneModelClient={
        startBusinessPage:async()=>{},reconcile:async()=>{},
        pageTransaction:async batch=>{
          if(batch){
            for(const {type,body} of batch.changes){
              if(type==='interaction'&&body.domain==='keepsake'&&body.remove)delete couples[body.role].keepsakes[body.id];
            }
            sequence++;
          }
          return {generation:'fixture',sequence};
        },
        profileStore:()=>({read:async()=>({roles})}),
        characterLifeStore:()=>({read:async()=>({collections}),projectEvents:()=>[],
          projectRole:role=>({...role,chatDaily:{}})}),
        socialStore:()=>({read:async()=>({keepsakes:[]}),project:()=>({couples:structuredClone(couples)})}),
        remainingAppsStore:()=>({read:async()=>({apps:[]}),project:()=>({})}),
        conversationStore:()=>({messages:async()=>({items:[]}),calls:async()=>({items:[]})}),
        libraryStore:()=>({
          reference:async()=>({state:'published',digest:'current'}),
          media:async id=>{
            downloads.push(id);
            return new Response('original',{headers:{ETag:'current'}});
          }
        })
      };
      globalThis.cache={name,ids,writes,downloads,store:await globalThis.openSnowPhonePage('fixture')};
    });
  };
  return {page,boot};
}

async function keys(page) {
  return page.evaluate(async()=>{
    const {name}=globalThis.cache;
    if(!(await globalThis.indexedDB.databases()).some(db=>db.name===name))return null;
    return new Promise((resolve,reject)=>{
      const request=globalThis.indexedDB.open(name);
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{
        const db=request.result;
        const keys=db.transaction('files').objectStore('files').getAllKeys();
        keys.onsuccess=()=>resolve(keys.result.map(id=>id[0]));
        keys.onerror=()=>reject(keys.error);
        db.close();
      };
    });
  });
}

test('opening and browsing a pinned original do not create a media database, explicit save still does',async t=>{
  const {page,boot}=await fixture(t);
  await boot();
  const result=await page.evaluate(async()=>{
    const {store,downloads,writes}=globalThis.cache;
    const photo=store.readState().couples.alpha.keepsakes.m.photo;
    const original=await store.media.blob(photo);
    await store.media.blob(photo);
    return [await original.text(),downloads.length,writes.length];
  });
  assert.deepEqual(result,['original',1,0]);
  assert.equal(await keys(page),null);
  await page.evaluate(()=>globalThis.cache.store.rememberMedia({role:'alpha',id:'m'},new Blob(['saved'])));
  assert.deepEqual(await keys(page),['a']);
});

test('reload and restore keep existing files untouched, clear removes only the chosen role',async t=>{
  const {page,boot}=await fixture(t);
  await page.evaluate(()=>new Promise((resolve,reject)=>{
    const request=globalThis.indexedDB.open('snow.media.v1.synthetic',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('files');
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result,tx=db.transaction('files','readwrite');
      for(const letter of ['a','b','c']){
        tx.objectStore('files').put({blob:new Blob([letter]),digest:letter==='b'?'current':'old'},letter.repeat(64));
      }
      tx.oncomplete=()=>{db.close();resolve();};
      tx.onabort=()=>reject(tx.error);
    };
  }));
  for(let i=0;i<2;i++){
    if(i)await page.reload();
    await boot();
    const result=await page.evaluate(async()=>{
      const {store,writes,downloads}=globalThis.cache;
      const restored=await globalThis.SnowPhoneModelClient.confirmRestoredPage();
      const {alpha,beta}=store.readState().couples;
      const photo=async role=>(await store.media.blob(role.keepsakes.m.photo)).text();
      return [restored,await photo(alpha),await photo(beta),downloads.length,writes.length];
    });
    assert.deepEqual(result,[true,'original','b',1,0]);
    assert.deepEqual(await keys(page),['a','b','c']);
  }
  // An unrelated confirmed write must not evict any pre-existing media.
  await page.evaluate(async()=>{
    const {store}=globalThis.cache,data=store.readState();
    data.note='synthetic';
    await store.commitRaw(JSON.stringify(data),store.readVersion());
  });
  assert.deepEqual(await keys(page),['a','b','c']);
  await page.evaluate(()=>globalThis.SnowPhoneModelClient.releaseRoleMedia('alpha'));
  assert.deepEqual(await keys(page),['b','c']);

  await page.reload();
  await boot();
  await page.evaluate(async()=>{
    const {store}=globalThis.cache,data=store.readState();
    delete data.couples.beta.keepsakes.m;
    await store.commitRaw(JSON.stringify(data),store.readVersion());
  });
  await page.waitForFunction(()=>globalThis.cache.writes.length===1);
  assert.deepEqual(await keys(page),[]);
});

test('snapshot reads overlap independent domains, preserve cursor and role order, and reject mixed revisions',async t=>{
  const {page,boot}=await fixture(t);
  await boot();
  const result=await page.evaluate(async()=>{
    const client=globalThis.SnowPhoneModelClient;
    const active=new Set(),overlap=[];
    for(const [name,methods] of Object.entries({
      profileStore:['read'],socialStore:['read'],remainingAppsStore:['read'],
      characterLifeStore:['read'],conversationStore:['messages','calls']
    })){
      const adapter=client[name]();
      client[name]=()=>adapter;
      for(const method of methods){
        const read=adapter[method];
        adapter[method]=async(...args)=>{
          const role=typeof args[0]==='string'?args[0]:'shared';
          const label=[name,method,role].join(':');
          active.add(label);
          overlap.push([...active]);
          await Promise.resolve();
          active.delete(label);
          if(method!=='messages')return read(...args);
          const {limit,after}=args[1];
          if(limit!==100||after&&after!==role)throw Error('cursor scope');
          return {items:[{id:role+(after?'2':'1'),profile:{}}],next:after?undefined:role};
        };
      }
    }
    const open=()=>globalThis.openSnowPhonePage('fixture');
    const {messages}= (await open()).readState();
    let sequence=0;
    client.pageTransaction=async()=>({generation:'fixture',sequence:sequence++});
    const error=await open().then(()=>null,e=>e.message);
    return {width:Math.max(...overlap.map(group=>group.length)),
      grouped:overlap.every(group=>new Set(group.map(label=>label.split(':').at(-1))).size===1),
      roleWidth:Math.max(...overlap.filter(group=>group[0].endsWith(':alpha')).map(group=>group.length)),
      ids:messages.map(m=>m.id),error};
  });
  assert.deepEqual(result,{width:4,grouped:true,roleWidth:3,ids:['alpha1','alpha2','beta1','beta2'],error:'business_revision_conflict'});
});

test('a tagged page starts once, reads only and rechecks the snapshot before use',async t=>{
  const {page,boot}=await fixture(t);
  await boot();
  await page.evaluate(()=>{
    const client=globalThis.SnowPhoneModelClient;
    globalThis.counts={sessions:0,heads:0,reads:0,writes:0};
    client.startBusinessPage=async()=>{globalThis.counts.sessions++;};
    client.pageTransaction=async batch=>{
      if(batch)globalThis.counts.writes++;
      return {generation:'fixture',sequence:globalThis.counts.heads++};
    };
    const profiles=client.profileStore();
    client.profileStore=()=>({read:async()=>{globalThis.counts.reads++;return profiles.read();}});
  });
  const script=await readFile(new URL('../../ai/sqlite-page.js',import.meta.url),'utf8');
  await page.addScriptTag({content:'document.currentScript.dataset.generation="fixture";'+script});
  assert.equal(await page.evaluate(()=>globalThis.counts.sessions),1);
  await assert.rejects(page.evaluate(()=>globalThis.openSnowPhonePage('fixture')),/business_revision_conflict/);
  assert.deepEqual(await page.evaluate(()=>globalThis.counts),{sessions:1,heads:2,reads:1,writes:0});
});
