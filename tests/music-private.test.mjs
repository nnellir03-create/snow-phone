import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

test('music iframe separates private from test and binds replies to its nonce',async()=>{
 const phone=fs.readFileSync(new URL('../frontend/music-account.js',import.meta.url),'utf8');
 const isolated='https://verify.snowphone.app';
 for(const [site,path] of [['private','private-challenge'],['test','challenge']]){
  const controls=new Map(),timers=[],window=new EventTarget(),proofs=[];
  function element(){
   return {style:{},setAttribute(){},remove(){},contentWindow:{},
    addEventListener(type,fn){this[type]=fn;},
    replaceChildren(...children){this.children=children;}};
  }
  const dialog={isConnected:true,closest(){return this;},querySelector(selector){
   if(!controls.has(selector))controls.set(selector,element());
   return controls.get(selector);
  }};
  const createAccount=vm.runInNewContext(phone+'\ncreateMusicAccount',{
   document:{createElement:element},window,location:{origin:'https://'+site+'.snowphone.app'},
   crypto:{randomUUID:()=>'abc'},SnowPhoneModelClient:{musicChallengeOrigin:isolated},
   setTimeout(fn){timers.push(fn);},clearTimeout(){}
  });
  const {setupNeteaseAccount}=createAccount({systemText:String,systemLocale:()=>'en',
   remoteMusic:()=>true,musicApp:{session(){},expired:()=>false},
   async musicAPI(endpoint,_,proof){
    if(endpoint==='account/status')return {loggedIn:false};
    if(endpoint==='qr/new')return {id:'test',image:'fixture'};
    if(endpoint==='qr/check?id=test')return {code:8821};
    if(endpoint==='qr/verify?id=test')proofs.push(proof.proof);
    return {code:803};
   }});
  const dispose=setupNeteaseAccount(dialog);
  await new Promise(resolve=>setImmediate(resolve));
  await timers.shift()();
  const qr=dialog.querySelector('[data-music-qr]');
  qr.children[1].click();
  const frame=qr.children[1];
  assert.ok(frame.src,'dedicated verification route');
  assert.equal(frame.src,isolated+'/'+path+'.html#abc');
  const answer=(source,nonce,origin=isolated)=>window.dispatchEvent(Object.assign(new Event('message'),{
    source,origin,data:{nonce,source:'snow-phone-netease-challenge',proof:'fixture'}
  }));
  answer(frame.contentWindow,'wrong');
  answer({},'abc');
  answer(frame.contentWindow,'abc','https://elsewhere.example');
  assert.deepEqual(proofs,[]);
  answer(frame.contentWindow,'abc');
  answer(frame.contentWindow,'abc');
  assert.deepEqual(proofs,['fixture']);
  dispose();
 }
 const page=fs.readFileSync(new URL('../deploy/private-challenge.html',import.meta.url),'utf8');
 assert.ok(page.includes('parentOrigin="https://private.snowphone.app"')&&page.includes('...message,nonce},parentOrigin)'));
 assert.ok(phone.includes('event.data?.nonce!==nonce')&&phone.includes('event.source!==frame.contentWindow'));
});
