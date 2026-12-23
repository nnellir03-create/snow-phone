import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {getEventListeners} from 'node:events';

const client=readFileSync(new URL('../../ai/core-client.js',import.meta.url),'utf8');
for(const event of ['pagehide','offline','cancel']){
  test('private stream stops on '+event+' without sending a replacement request',async()=>{
    const window=new EventTarget(),started=Promise.withResolvers(),stop=new AbortController();
    let sends=0;
    const sandbox={window,AbortController,AbortSignal,location:new URL('http://127.0.0.1:8765'),
      fetch:async(path,options)=>{
        if(path.endsWith('/session'))return Response.json({csrf:'fixture'});
        assert.equal(path,'/api/v1/b2/private-chat');
        sends++;
        started.resolve(options.signal);
        return new Promise((_,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));
      }};
    runInNewContext(client,sandbox);
    const pending=sandbox.SnowPhoneModelClient.privateChat({},stop.signal);
    const signal=await Promise.race([started.promise,pending]);
    if(event==='cancel')stop.abort();
    else window.dispatchEvent(new Event(event));
    const aborted=signal.aborted;
    stop.abort();
    await assert.rejects(pending);
    assert.equal(aborted,true);
    assert.equal(sends,1);
    for(const name of ['pagehide','offline'])assert.equal(getEventListeners(window,name).length,0);
  });
}

import {connect,createServer} from 'node:net';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {listen} from '../../deploy/foreground.mjs';
import {foreground} from '../dist/core/foreground.js';
import {EndpointPolicy} from '../dist/upstream.js';

test('only the private chat relay can wait through upstream silence and closes both ends on cancel',{timeout:8000},async t=>{
  const pipes=process.platform==='win32';
  const dir=pipes?'\\\\.\\pipe\\sp-'+randomUUID():mkdtempSync(join(tmpdir(),'sp-'));
  const fixture=createServer();
  fixture.listen(0,'127.0.0.1');
  await once(fixture,'listening');
  const sockets=[];
  const relay=listen(dir,new EndpointPolicy(async()=>[{address:'8.8.8.8'}]),options=>{
    assert.deepEqual(options,{host:'8.8.8.8',port:443,family:4});
    const peer=connect(fixture.address().port,'127.0.0.1');
    sockets.push(peer);
    return peer;
  });
  t.after(()=>{
    for(const connection of sockets)connection.destroy();
    fixture.close();
    relay.close();
    if(!pipes)rmdirSync(dir);
  });
  await once(relay,'listening');
  for(const waitForReply of [true,false]){
    const controller=new AbortController();
    const incoming=once(fixture,'connection');
    const call=foreground(dir).transport(new URL('https://chat.example/v1/'),{
      method:'POST',headers:{},signal:controller.signal,waitForReply
    });
    const [serverSide]=await Promise.race([incoming,call.then(()=>assert.fail('unexpected response'))]);
    sockets.push(serverSide);
    serverSide.resume();
    const peer=sockets.at(-2);
    const ended=once(serverSide,'close');
    assert.equal(peer.timeout??0,waitForReply?0:90000);
    controller.abort();
    await assert.rejects(call);
    await ended;
  }
});
