import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {buildGateway} from '../dist/app.js';
import {MockProvider} from '../dist/providers.js';

const path='/api/v1/ai';
const bridgeFile=fileURLToPath(new URL('../../nellie-music.cjs',import.meta.url));
const bootstrap='synthetic_bridge_bootstrap_only_12345';
const profile={id:'mock',kind:'text',provider:'mock',model:'mock',capabilities:['text','stream']};
async function port(){
  const server=createServer();
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const value=server.address().port;
  await new Promise(resolve=>server.close(resolve));
  return value;
}
async function waitFor(state, expected) {
  for(let index=0;index<50;index++){
    const info=await state();
    if(info.state===expected)return info;
    await delay(20);
  }
  assert.fail('Request did not reach '+expected);
}
function sseId(line){
  return JSON.parse(line.split('\n').find(title=>title.startsWith('data: ')).slice(6)).requestId;
}

test('real loopback bridge handles sessions, explicit cancellation and disconnect without remote exposure', {timeout:10000}, async t=>{
  const gatewayPort=await port();
  let bridgePort=await port();
  while(bridgePort===gatewayPort)bridgePort=await port();
  const origin='http://127.0.0.1:'+bridgePort;
  const gatewayOrigin='http://127.0.0.1:'+gatewayPort;
  class Suspended extends MockProvider {
    async *stream(input){
      yield {delta:'首段'};
      await delay(10000,undefined,{signal:input.signal});
      yield {done:true};
    }
  }
  const gateway=buildGateway({origin:gatewayOrigin,bridgeOrigin:origin,bootstrap,
    modelConfig:{profiles:[profile],defaults:{text:'mock'}},providers:{mock:new Suspended()}});
  await gateway.listen({host:'127.0.0.1',port:gatewayPort});
  t.after(()=>gateway.close());
  const bridge=spawn(process.execPath,[bridgeFile],{windowsHide:true,stdio:['ignore','pipe','pipe'],
    env:{...process.env,NELLIE_MUSIC_PORT:String(bridgePort),SNOW_AI_PORT:String(gatewayPort),
      NELLIE_MUSIC_TAILNET_ORIGIN:'https://mock.example',NELLIE_MUSIC_TAILNET_LOGIN:'fake-user'}});
  t.after(async()=>{if(bridge.exitCode===null){const exited=once(bridge,'exit');bridge.kill();await exited;}});
  await Promise.race([once(bridge.stdout,'data'),once(bridge,'exit').then(()=>assert.fail('Bridge failed to start'))]);
  assert.equal((await fetch(origin+path+'/health')).status,200);
  assert.equal((await fetch(origin+path+'/health',{headers:{host:'mock.example','tailscale-user-login':'fake-user'}})).status,403);
  assert.equal((await fetch(origin+path+'/health',{headers:{'x-forwarded-host':'mock.example'}})).status,403);
  assert.equal((await fetch(origin+path+'/session',{method:'POST',headers:{origin:'https://mock.example',authorization:'Bearer '+bootstrap}})).status,403);
  const session=await fetch(origin+path+'/session',{method:'POST',headers:{origin,authorization:'Bearer '+bootstrap}});
  assert.equal(session.status,200);
  const auth={origin,cookie:session.headers.get('set-cookie').split(';')[0],'x-snow-csrf':(await session.json()).csrf,'content-type':'application/json'};
  const detail=id=>async()=> (await fetch(origin+path+'/requests/'+id,{headers:auth})).json();
  const body=turnId=>JSON.stringify({scene:'desktop-note',turnId,
    selection:{id:'active',legacyProfileId:'mock',model:'mock',mock:true},
    input:{current:{text:'synthetic'},history:[]}});

  const turn=randomUUID();
  const response=await fetch(origin+path+'/text/stream',{method:'POST',headers:auth,body:body(turn)});
  assert.equal(response.status,200);
  const reader=response.body.getReader();
  const first=Buffer.from((await reader.read()).value).toString();
  const id=sseId(first);
  assert.equal(response.headers.get('x-request-id'),id);
  assert.equal((await fetch(origin+path+'/requests/'+id+'/cancel',{method:'POST',headers:auth,body:'{}'})).status,202);
  let remainder='';
  for (;;) {
    const chunk=await reader.read();
    if(chunk.done)break;
    remainder+=Buffer.from(chunk.value).toString();
  }
  assert.match(remainder,/request_cancelled/);
  assert.doesNotMatch(remainder,/event: done/);
  assert.equal((await waitFor(detail(id),'cancelled')).calls,1);
  assert.equal((await fetch(origin+path+'/text',{method:'POST',headers:auth,body:body(turn)})).status,409);

  const controller=new AbortController();
  const disconnected=await fetch(origin+path+'/text/stream',{method:'POST',headers:auth,body:body(randomUUID()),signal:controller.signal});
  const id2=disconnected.headers.get('x-request-id');
  controller.abort();
  assert.equal((await waitFor(detail(id2),'cancelled')).calls,1);
});
