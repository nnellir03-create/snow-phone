import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {LocalAccess} from '../server/dist/security.js';
import {privateProxy} from '../server/dist/core/private-proxy.js';
const newKey=()=>randomBytes(32).toString('hex');
const context=host=>{
  const origin='https://'+host;
  const access=new LocalAccess('http://127.0.0.1:8765',newKey(),{name:'scope',path:'/api/v1'},undefined,origin);
  const req={raw:{socket:{}},headers:{host,origin,'sec-fetch-site':'same-origin','sec-fetch-mode':'same-origin','sec-fetch-dest':'empty','x-snow-phone-settings':'1'},method:'POST'};
  let cookie;
  const issue=()=>access.openFromSettings(req,{header(_name,value){cookie=value.split(';')[0];}});
  const session=issue();
  const read=value=>access.resume({...req,method:'GET',headers:{...req.headers,cookie:value}});
  assert.equal(read(cookie).csrf,session.csrf);
  return {cookie,issue,read,session};
};
const a=context('one.test'),b=context('two.test');
assert.throws(()=>a.read(b.cookie),e=>e.status===401);
assert.throws(()=>b.read(a.cookie),e=>e.status===401);
const now=Date.now;
try{
  Date.now=()=>now()+3601000;
  assert.throws(()=>a.read(a.cookie),e=>e.status===401);
  assert.notEqual(a.issue().csrf,a.session.csrf);
}finally{Date.now=now;}
for(const origin of ['',undefined,'https://bad.example:443','https://*.test','http://bad.example','https://user@bad.example']){
  assert.throws(()=>privateProxy({SP_PRIVATE_ORIGIN:origin,SP_PRIVATE_MODE:'unix',SP_SCOPE:'test'}));
}
console.log('Session isolation, expiry, renewal and invalid configuration PASS');
