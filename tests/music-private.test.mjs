import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
test('music iframe separates private from test and binds replies to its nonce',()=>{
 const phone=fs.readFileSync(new URL('../小手机.html',import.meta.url),'utf8');
 const code=phone.match(/const verificationPath=.*;\s*frame.src=.*;/)?.[0];
 assert.ok(code,'dedicated verification route');
 const isolated='https://verify.snowphone.app';
 for(const [site,path] of [['private','private-challenge'],['test','challenge']]){
  const frame={};
  vm.runInNewContext(code,{frame,location:{origin:'https://'+site+'.snowphone.app'},isolated,nonce:'abc'});
  assert.equal(frame.src,isolated+'/'+path+'.html#abc');
 }
 const page=fs.readFileSync(new URL('../deploy/private-challenge.html',import.meta.url),'utf8');
 assert.ok(page.includes('parentOrigin="https://private.snowphone.app"')&&page.includes('...message,nonce},parentOrigin)'));
 assert.ok(phone.includes('event.data?.nonce!==nonce')&&phone.includes('event.source!==frame.contentWindow'));
});
