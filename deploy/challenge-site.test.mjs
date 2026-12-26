import {page as render} from './challenge-site.mjs';
import {chromium} from 'playwright';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const root='https://private.example',site='https://verify.example';
assert.throws(()=>render(root,root));
assert.throws(()=>render(root,'http://verify.example'));
const ui=readFileSync('frontend/music-account.js','utf8');
assert.match(ui,/function createMusicAccount\(/);
const browser=await chromium.launch({args:['--no-sandbox']});
try{
 const p=await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
 await p.route('**/*',r=>{
 const u=r.request().url();
 if(u===root+'/')return r.fulfill({contentType:'text/html',body:`<meta charset="UTF-8"><body>
 <div class="stage"><h1></h1><section>
   <div data-music-qr></div><div data-qr-heading></div><div class="profile-note"></div>
   <button data-open-library></button><button data-qr-login></button><button data-qr-logout></button>
 </section></div>
 <script src="/frontend/music-account.js"></script><script>
 const SnowPhoneModelClient={musicChallengeOrigin:'${site}'};
 window.results=[];
 createMusicAccount({
   systemText:text=>text,systemLocale:()=>'zh',remoteMusic:()=>true,
   musicApp:{session(){},expired:()=>false},
   musicAPI:async (action,write,verification)=>{
     if(action==='account/status')return {loggedIn:false};
     if(action==='qr/new')return {id:'test',image:'data:image/gif;base64,R0lGODlhAQABAAAAACw='};
     if(action==='qr/check?id=test')return {code:8821};
     if(action==='qr/verify?id=test'){results.push(verification.proof);return {code:803};}
     throw Error(action);
   }
 }).setupNeteaseAccount(document.querySelector('section'));
 </script>`});
 if(u===root+'/frontend/music-account.js')return r.fulfill({contentType:'text/javascript; charset=utf-8',body:ui});
 if(u.startsWith(site+'/challenge.html'))return r.fulfill({contentType:'text/html',headers:{'content-security-policy':"sandbox allow-scripts allow-same-origin; frame-ancestors "+root+"; base-uri 'none'; object-src 'none'; form-action 'none'"},body:render(root,site)});
 return r.fulfill({contentType:'text/javascript',body:u.includes('load.min')?`window.initNECaptcha=(o,ok)=>{localStorage.setItem('synthetic','1');let denied=false;try{void parent.document.cookie}catch{denied=true}if(!denied)throw Error('isolation');ok({popUp(){}});window.complete=()=>o.onVerify(null,{validate:'synthetic'})}`:''});
 });
 p.on('pageerror',e=>console.error(e.message));
 await p.goto(root+'/');
 await p.getByText('开始安全验证').click({timeout:4000});
 await p.locator('iframe').waitFor({timeout:4000});
 const f=p.frames()[1];await f.waitForFunction(()=>!!window.complete,null,{timeout:4000});
 await f.evaluate(()=>parent.postMessage({source:'snow-phone-netease-challenge',nonce:'wrong',proof:'bad'},'https://private.example'));
 await p.evaluate(()=>window.postMessage({source:'snow-phone-netease-challenge',nonce:document.querySelector('iframe').src.split('#')[1],proof:'bad'},location.origin));
 await f.evaluate(()=>window.complete());await p.waitForFunction(()=>results.length>0,null,{timeout:4000});
 assert.deepEqual(await p.evaluate(()=>results),['synthetic']);
 console.log('isolated storage, parent denial, rejected nonce and source, synthetic completion PASS');
}finally{await browser.close()}
