import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {test} from 'node:test';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';

const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aaksAAAAASUVORK5CYII=';
const prefix='/api/v1/b2/image',origin='http://127.0.0.1:8765';
const bootstrap='synthetic_image_access_1234567890';

async function session(app){
  const direct={host:'127.0.0.1:8765',origin};
  const opened=await app.inject({method:'POST',url:'/api/v1/b2/session',headers:{...direct,authorization:'Bearer '+bootstrap}});
  return {...direct,cookie:opened.headers['set-cookie'].split(';')[0],'x-snow-csrf':opened.json().csrf};
}

test('image configuration, outbound snapshots, trusted transport, format validation and redacted diagnostics',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'snow-phone-image-')),file=join(folder,'synthetic.sqlite3');
  const repository=new ConfigRepository(file),calls=[];
  let result=()=>Response.json({data:[{b64_json:png}],usage:{total_tokens:8}}),switchTo;
  const app=createCore({port:8765,bootstrap,repository,approveAddress:async()=>{},transport:async(url,request)=>{
    calls.push({url:url.href,headers:request.headers,body:request.body&&JSON.parse(Buffer.from(request.body).toString())});
    if(url.pathname.endsWith('/models'))return Response.json({data:[{id:'img-fixture'}]});
    if(url.hostname==='cdn.example.test')return new Response(Buffer.from(png,'base64'),{headers:{'Content-Type':'image/png'}});
    if(switchTo){repository.image.activate(switchTo,repository.image.read().revision);switchTo=undefined;}
    return result();
  }});
  t.after(async()=>{await app.close();rmSync(folder,{recursive:true,force:true});});
  const headers=await session(app);
  const invoke=(method,path,payload,override={})=>app.inject({method,url:prefix+path,headers:{...headers,...override},payload});
  const good=async(method,path,payload)=>{
    const response=await invoke(method,path,payload);assert.equal(response.statusCode,200,response.body);return response.json();
  };
  const prompt={prompt:'保留原始描述',attemptId:randomUUID()};
  assert.equal((await invoke('POST','/generate',prompt,{cookie:''})).statusCode,401);
  assert.equal((await invoke('POST','/generate',prompt,{'x-snow-csrf':'wrong'})).statusCode,403);
  assert.equal((await invoke('POST','/generate',prompt)).json().error,'image_not_configured');
  assert.equal(calls.length,0);
  const draft=(label,key,base,model,parameters={})=>({revision:repository.image.read().revision,label,key,base,model,parameters,protocol:'openai-compatible'});
  const first=draft('First','fixture-image-key-1','https://first.example.test/custom/v1/images/generations','img-1',{size:'1024x1024'});
  const a=(await good('POST','/settings',first)).configs[0].id;
  const second=draft('Second','fixture-image-key-2','https://second.example.test/images','img-2');
  const b=(await good('POST','/settings',second)).configs.find(item=>item.label==='Second').id;
  assert.doesNotMatch(JSON.stringify(await good('GET','/settings')),/fixture-image-key/);
  assert.equal((await invoke('PATCH','/settings/'+a,{...first,revision:2,key:undefined,base:'https://new.example.test/v1'})).json().error,'new_key_required');
  const catalog=await good('POST','/catalog',{revision:2,base:first.base,id:a});
  assert.deepEqual(catalog.items,['img-fixture']);
  assert.equal(calls.at(-1).url,'https://first.example.test/custom/v1/models');
  await good('POST','/settings/'+a+'/activate',{revision:2});
  switchTo=b;
  const initial=await good('POST','/generate',prompt);
  assert.equal(initial.detail.revision,3);
  assert.equal(initial.image,'data:image/png;base64,'+png);
  assert.deepEqual(initial.usage,{total_tokens:8});
  assert.deepEqual(calls.at(-1).body,{prompt:prompt.prompt,model:'img-1',n:1,size:'1024x1024'});
  assert.equal(calls.at(-1).url,'https://first.example.test/custom/v1/images/generations');
  assert.equal((await invoke('POST','/generate',prompt)).statusCode,409);
  assert.equal((await invoke('POST','/generate',{...prompt,model:'override'})).statusCode,400);
  const again=()=>({...prompt,attemptId:randomUUID()});
  result=()=>Response.json({data:[{url:'https://cdn.example.test/synthetic.png?signature=fixture'}]});
  const viaUrl=await good('POST','/generate',again());
  assert.equal(viaUrl.detail.revision,4);
  assert.equal(viaUrl.detail.calls,2);
  assert.deepEqual(calls.at(-2).body,{prompt:prompt.prompt,model:'img-2',n:1});
  assert.equal(calls.at(-1).headers.Authorization,undefined);
  assert.doesNotMatch(JSON.stringify(viaUrl.detail),/signature|fixture-image-key/);
  for(const [response,code] of [
    [()=>Response.json({data:[{url:'https://127.0.0.1/image.png'}]}),'image_download_failed'],
    [()=>Response.json({data:[{b64_json:'%%%%'}]}),'image_invalid_base64'],
    [()=>Response.json({data:[{b64_json:Buffer.alloc(50).toString('base64')}]}),'image_invalid_format'],
    [()=>Response.json({data:[{b64_json:Buffer.alloc(8*1024*1024+1).toString('base64')}]}),'image_too_large'],
    [()=>Response.json({data:[]}),'image_invalid_upstream_reply'],
    ...[[401,'image_authentication_failed'],[403,'image_permission_denied'],[404,'image_upstream_not_found'],
      [429,'image_rate_limited'],[502,'image_upstream_failed']].map(([status,error])=>[
        ()=>Response.json({error:{message:'fixture-image-key-2'}},{status}),error]),
    [()=>Response.json({error:{code:'content_policy_violation'}},{status:400}),'image_content_rejected'],
    [()=>Response.json({error:{param:'size'}},{status:400}),'image_size_unsupported']
  ]){
    result=response;
    const invalid=await invoke('POST','/generate',again());
    assert.equal(invalid.json().error,code);
    assert.equal(invalid.json().detail.calls,1);
    assert.doesNotMatch(invalid.body,/fixture-image-key/);
  }
  const reopened=new ConfigRepository(file);
  assert.equal(reopened.image.snapshot().id,b);
  assert.equal(reopened.image.snapshot().revision,4);
  reopened.close();
  assert.equal(repository.read().revision,0);
  assert.equal(repository.voice.read().revision,0);
  await good('DELETE','/settings/'+b,{revision:4});
  assert.equal((await invoke('POST','/generate',again())).json().error,'image_not_configured');
});

test('image timeout stops one in-flight request without retries',async t=>{
  const repository=new ConfigRepository(':memory:');
  repository.image.save({revision:0,label:'Fixture',base:'https://provider.example.test/v1/',key:'fixture-image-key',
    model:'image-model',protocol:'openai-compatible',parameters:{}});
  repository.image.activate(repository.image.read().configs[0].id,1);
  let requests=0,aborted=false;
  const app=createCore({port:8765,bootstrap,repository,imageTimeout:15,transport:async(_url,{signal})=>{
    requests++;
    return new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>{aborted=true;reject(signal.reason);},{once:true}));
  }});
  t.after(()=>app.close());
  const response=await app.inject({method:'POST',url:prefix+'/generate',headers:await session(app),
    payload:{prompt:'A ceramic cup',attemptId:randomUUID()}});
  assert.equal(response.statusCode,504);
  assert.equal(response.json().error,'image_upstream_timeout');
  assert.equal(requests,1);
  assert.equal(aborted,true);
});

test('reference image uses one multipart edit and never falls back to text generation',async t=>{
  const repository=new ConfigRepository(':memory:'),calls=[];
  const app=createCore({port:8765,bootstrap,repository,approveAddress:async()=>{},transport:async(url,request)=>{
    calls.push({url,request});
    return Response.json({data:[{b64_json:png}]});
  }});
  t.after(()=>app.close());
  const headers=await session(app);
  const post=(path,payload)=>app.inject({method:'POST',url:prefix+path,headers,payload});
  const first=await post('/settings',{revision:0,label:'Test',key:'synthetic-image-key',base:'https://fixture.test/v1/',model:'image',parameters:{},protocol:'openai-compatible'});
  await post('/settings/'+first.json().configs[0].id+'/activate',{revision:1});
  const send=reference=>post('/generate',{prompt:'In a garden',attemptId:randomUUID(),reference});
  assert.notEqual((await send('https://fixture.test/ref')).statusCode,200);
  const response=await send('data:image/png;base64,'+png);
  assert.equal(response.statusCode,200,response.body);
  assert.equal(calls.length,1);
  const [{url,request}]=calls;
  assert.equal(url.pathname,'/v1/images/edits');
  const form=await new Response(request.body,{headers:request.headers}).formData();
  assert.equal(form.get('prompt'),'In a garden');
  assert.equal(form.get('model'),'image');
  assert.deepEqual(Buffer.from(await form.get('image').arrayBuffer()),Buffer.from(png,'base64'));
});

test('a configured edits URL resolves once and an unsupported edit never sends a second request',async t=>{
  const repository=new ConfigRepository(':memory:'),calls=[];
  const app=createCore({port:8765,bootstrap,repository,approveAddress:async()=>{},transport:async url=>{
    calls.push(url.pathname);
    return Response.json({error:{message:'fixture private rejection'}},{status:404});
  }});
  t.after(()=>app.close());
  const headers=await session(app);
  const post=(path,payload)=>app.inject({method:'POST',url:prefix+path,headers,payload});
  const saved=await post('/settings',{revision:0,label:'Test',key:'synthetic-image-key',base:'https://fixture.test/custom/v1/images/edits',model:'image',parameters:{},protocol:'openai-compatible'});
  await post('/settings/'+saved.json().configs[0].id+'/activate',{revision:1});
  const response=await post('/generate',{prompt:'Private scene',attemptId:randomUUID(),reference:'data:image/png;base64,'+png});
  assert.equal(response.statusCode,502);
  assert.deepEqual(calls,['/custom/v1/images/edits']);
  assert.doesNotMatch(response.body,/Private scene|private rejection|base64/);
});
