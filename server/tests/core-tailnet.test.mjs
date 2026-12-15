import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';

test('private HTTPS Tailnet uses the same core with identity, origin and separate session checks',async t=>{
  const port=8765,origin='https://snow-phone.fixture.ts.net',local='http://127.0.0.1:'+port;
  const bootstrap='synthetic_loopback_bootstrap_123456789';
  const tailnet={origin,login:'owner@example.test',bootstrap:'synthetic_tailnet_bootstrap_1234567890'};
  const repository=new ConfigRepository(':memory:');
  const base='https://provider.example.test/custom/';
  repository.approve(base,repository.read().revision);
  const id=repository.save({label:'Fixture',base,key:'fixture-supplier-credential',protocol:'openai-compatible',
    model:'fixture-model',parameters:{}},repository.read().revision);
  repository.activate(id,repository.read().revision);
  const outgoing=[];
  const app=createCore({port,bootstrap,tailnet,repository,transport:async(url,request)=>{
    outgoing.push({target:url.href,payload:JSON.parse(Buffer.from(request.body).toString())});
    return Response.json({choices:[{message:{content:'{"reply":"合成手机回复"}'}}]});
  }});
  t.after(()=>app.close());
  const headers={host:new URL(origin).host,'x-forwarded-proto':'https','tailscale-user-login':tailnet.login};
  const inject=(method,url,withHeaders=headers,payload)=>app.inject({method,url,headers:withHeaders,payload});
  const pre='/api/v1/b2';
  const sessionHeaders={...headers,origin};
  assert.equal((await inject('GET','/snow-phone')).statusCode,200);
  assert.match((await inject('GET','/ai/core-client.js')).body,/SnowPhoneModelClient/);
  assert.equal((await inject('GET','/model-settings/')).statusCode,200);
  assert.equal((await inject('GET','/ai/core-client.js',{...headers,'tailscale-user-login':'other@example.test'})).statusCode,403);
  assert.equal((await inject('GET','/snow-phone',{...headers,'x-forwarded-proto':'http'})).statusCode,403);
  assert.equal((await inject('GET',pre+'/settings')).statusCode,401);
  const autoHeaders={...sessionHeaders,'x-snow-phone-settings':'1','sec-fetch-site':'same-origin',
    'sec-fetch-mode':'same-origin','sec-fetch-dest':'empty'};
  assert.equal((await inject('POST',pre+'/settings-session',{...autoHeaders,'tailscale-user-login':'other@example.test'})).statusCode,403);
  const automatic=await inject('POST',pre+'/settings-session',autoHeaders);
  assert.equal(automatic.statusCode,200);
  assert.match(automatic.headers['set-cookie'],/HttpOnly; SameSite=Strict;.*; Secure$/);
  assert.equal((await inject('POST',pre+'/session',{...sessionHeaders,authorization:'Bearer '+bootstrap})).statusCode,401);
  assert.equal((await inject('POST',pre+'/session',{...sessionHeaders,origin:local,authorization:'Bearer '+tailnet.bootstrap})).statusCode,403);
  const open=await inject('POST',pre+'/session',{...sessionHeaders,authorization:'Bearer '+tailnet.bootstrap});
  assert.equal(open.statusCode,200);
  assert.match(open.headers['set-cookie'],/HttpOnly; SameSite=Strict;.*; Secure$/);
  const cookie=open.headers['set-cookie'].split(';')[0];
  assert.equal((await inject('GET',pre+'/settings',{host:new URL(local).host,cookie})).statusCode,401);
  assert.equal((await inject('GET',pre+'/settings',{...headers,cookie})).statusCode,200);
  const body={turnId:randomUUID(),attemptId:randomUUID(),stream:false,context:{},input:{current:{text:'手机端原文'},history:[]}};
  assert.equal((await inject('POST',pre+'/private-chat',{...sessionHeaders,cookie},body)).statusCode,403);
  assert.equal(outgoing.length,0);
  const authenticated={...sessionHeaders,cookie,'x-snow-csrf':open.json().csrf};
  const result=await inject('POST',pre+'/private-chat',authenticated,body);
  assert.equal(result.statusCode,200);
  assert.deepEqual(result.json().reply.bubbles,['合成手机回复']);
  assert.equal((await inject('POST',pre+'/private-chat',authenticated,body)).statusCode,409);
  assert.equal(outgoing.length,1);
  assert.equal(outgoing[0].target,base+'chat/completions');
  assert.equal(outgoing[0].payload.messages.at(-1).content,'手机端原文');
});
