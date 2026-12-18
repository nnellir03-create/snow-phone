import {page as render} from './challenge-site.mjs';
import {chromium} from 'playwright';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const root='https://private.example',site='https://verify.example';
assert.throws(()=>render(root,root));
assert.throws(()=>render(root,'http://verify.example'));
const ui=readFileSync('小手机.html','utf8');
const from=ui.indexOf('const isolated=remoteMusic()'),to=ui.indexOf('const frameTimer=',from);
assert(from>0&&to>from);
const browser=await chromium.launch({args:['--no-sandbox']});
try{
 const p=await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
 await p.route('**/*',r=>{
 const u=r.request().url();
 if(u===root+'/')return r.fulfill({contentType:'text/html',body:`<body><script>
 const frame=document.createElement('iframe'),frameTimer=0,remoteMusic=()=>true,
 SnowPhoneModelClient={musicChallengeOrigin:'${site}'},qr=document.createElement('div'),message=document.createElement('p'),
 disposeChallenge=()=>{},poll=x=>window.results.push(x.proof);window.results=[];
 ${ui.slice(from,to)}
 window.addEventListener('message',receive);document.body.append(frame);
 </script>`});
 if(u.startsWith(site+'/challenge.html'))return r.fulfill({contentType:'text/html',headers:{'content-security-policy':"sandbox allow-scripts allow-same-origin; frame-ancestors "+root+"; base-uri 'none'; object-src 'none'; form-action 'none'"},body:render(root,site)});
 return r.fulfill({contentType:'text/javascript',body:u.includes('load.min')?`window.initNECaptcha=(o,ok)=>{localStorage.setItem('synthetic','1');let denied=false;try{void parent.document.cookie}catch{denied=true}if(!denied)throw Error('isolation');ok({popUp(){}});window.complete=()=>o.onVerify(null,{validate:'synthetic'})}`:''});
 });
 p.on('pageerror',e=>console.error(e.message));
 await p.goto(root+'/');
 const f=p.frames()[1];await f.waitForFunction(()=>!!window.complete,null,{timeout:4000});
 await f.evaluate(()=>parent.postMessage({source:'snow-phone-netease-challenge',nonce:'wrong',proof:'bad'},'https://private.example'));
 await p.evaluate(()=>window.postMessage({source:'snow-phone-netease-challenge',nonce:document.querySelector('iframe').src.split('#')[1],proof:'bad'},location.origin));
 await f.evaluate(()=>window.complete());await p.waitForFunction(()=>results.length>0,null,{timeout:4000});
 assert.deepEqual(await p.evaluate(()=>results),['synthetic']);
 console.log('isolated storage, parent denial, rejected nonce and source, synthetic completion PASS');
}finally{await browser.close()}
