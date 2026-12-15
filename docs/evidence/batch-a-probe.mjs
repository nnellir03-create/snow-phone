import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {runInNewContext} from 'node:vm';

// Run from the isolated baseline checkout after compiling server/.
const {buildGateway}=await import(pathToFileURL(resolve('server/dist/app.js')));
const origin='http://127.0.0.1:8766', pre='/api/v1/ai', host=new URL(origin).host;
const api='https://audit.invalid/v1', bad=api+'/models', root='https://audit.invalid';
const token='synthetic-reproduction-bootstrap-1234', seen=[];
const app=buildGateway({origin,bootstrap:token,allowReal:true,modelConfig:{profiles:[],defaults:{}},
  upstreams:[api,bad,root],textTransport:async(url,request)=>{
    const body=JSON.parse(Buffer.from(request.body).toString());
    seen.push({url:url.href,model:body.model});
    if(url.pathname!=='/v1/chat/completions')return Response.json({error:{type:'not_found'}},{status:404});
    if(body.messages.at(-1).content==='upstream offline')return new Response('synthetic',{status:521});
    const delta=JSON.stringify({choices:[{delta:{content:JSON.stringify({reply:'synthetic reply'})}}]});
    return new Response('data: '+delta+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
  }});
const log=(name,detail)=>console.log(name,JSON.stringify(detail));
const html=readFileSync('小手机.html','utf8');
const line=pattern=>html.split(/\r?\n/).findIndex(row=>row.includes(pattern))+1;
const chat=html.slice(html.indexOf('async function replyToPrivateMessage('),html.indexOf('function readReactions('));
assert.match(chat,/if\(!authorizeTextRequest\(selection\)\)/);
assert.doesNotMatch(chat,/\bconfirm\s*\(\s*t\s*\(/);
log('current-source',{helper:line('function authorizeTextRequest'),call:line('if(!authorizeTextRequest(selection)){'),historicalConfirmT:false});
try {
  const session=await app.inject({method:'POST',url:pre+'/session',headers:{host,origin,authorization:'Bearer '+token}});
  assert.equal(session.statusCode,200);
  const headers={host,origin,cookie:session.headers['set-cookie'].split(';')[0],'x-snow-csrf':session.json().csrf};
  const run=(url,text='synthetic input',route='/text/stream',auth=headers)=>app.inject({method:'POST',url:pre+route,headers:auth,payload:{
    scene:'private-chat',turnId:randomUUID(),attemptId:randomUUID(),authorizeReal:true,
    selection:{id:'synthetic-active',api:url,apiKey:'synthetic-only',model:'[fixture]model'},input:{current:{text},history:[]}
  }});
  const summary=res=>{
    const parsed=res.headers['content-type']?.startsWith('text/event-stream')
      ?JSON.parse(res.body.match(/event: (?:done|error)\ndata: ([^\n]+)/)[1]):res.json().error;
    return {http:res.statusCode,code:parsed?.code,upstream:parsed?.upstream?.status,reply:!!parsed?.reply};
  };
  for(const [name,input,target] of [['base',api,'/v1/chat/completions'],['full',api+'/chat/completions','/v1/chat/completions'],
    ['root',root,'/chat/completions'],['models',bad,'/v1/models/chat/completions']]){
    const result=summary(await run(input));
    assert.equal(new URL(seen.at(-1).url).pathname,target);
    assert.equal(seen.at(-1).model,'[fixture]model');
    if(name==='root'||name==='models'){assert.equal(result.upstream,404);assert.equal(result.code,'provider_failed');}
    else assert.equal(result.reply,true);
    log(name,{...seen.at(-1),...result});
  }
  const count=seen.length;
  const local=summary(await run(api,'synthetic','/missing'));
  assert.equal(local.http,404);assert.equal(local.code,'route_not_found');
  const unauth=summary(await run(api,'synthetic','/text/stream',{host,origin}));
  assert.equal(unauth.http,401);assert.equal(unauth.code,'session_required');
  const csrf=summary(await run(api,'synthetic','/text/stream',{...headers,'x-snow-csrf':'wrong'}));
  assert.equal(csrf.http,403);assert.equal(csrf.code,'csrf_invalid');
  const blocked=summary(await run('https://blocked.invalid/v1'));
  assert.equal(blocked.code,'endpoint_forbidden');assert.equal(seen.length,count);
  log('local-route-missing',local);log('no-session',unauth);log('bad-csrf',csrf);log('off-allowlist',blocked);
  const offline=summary(await run(api,'upstream offline'));
  assert.equal(offline.http,200);assert.equal(offline.code,'provider_failed');assert.equal(offline.upstream,521);
  log('upstream-offline',offline);
}finally{await app.close();}

async function port(){
  const probe=createServer();
  await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));
  const number=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  return number;
}
async function kill(child){
  if(child.exitCode!==null)return;
  const exited=once(child,'exit');
  child.kill();
  await exited;
}

const impostor=spawn(process.env.SNOW_PHONE_PROBE_PYTHON||'python',['-u','-c',`
from http.server import BaseHTTPRequestHandler, HTTPServer
class Empty404(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(404)
        self.send_header("Content-Length", "0")
        self.end_headers()
    do_POST = do_GET
server = HTTPServer(("127.0.0.1", 0), Empty404)
print(server.server_port, flush=True)
server.serve_forever()
`],{stdio:['ignore','pipe','inherit'],windowsHide:true});
try{
  const [ready]=await once(impostor.stdout,'data');
  const occupied=Number(String(ready).trim()), bridgePort=await port();
  const bridge=spawn(process.execPath,['snow-phone-music.cjs'],{stdio:['ignore','pipe','inherit'],windowsHide:true,
    env:{...process.env,SNOW_PHONE_MUSIC_PORT:String(bridgePort),SNOW_AI_PORT:String(occupied),
      SNOW_PHONE_MUSIC_TAILNET_ORIGIN:'',SNOW_PHONE_MUSIC_TAILNET_LOGIN:''}});
  try{
    await once(bridge.stdout,'data');
    const address='http://127.0.0.1:'+bridgePort;
    const response=await fetch(address+pre+'/health');
    const body=await response.text();
    assert.equal(response.status,404);assert.equal(body,'');assert.equal(response.headers.get('x-request-id'),null);
    const ctx={location:new URL(address),fetch:(url,opts)=>fetch(address+url,{...opts,
      headers:{...opts?.headers,...(opts?.method==='POST'&&{Origin:address})}})};
    runInNewContext(readFileSync('ai/gateway-client.js','utf8'),ctx);
    await assert.rejects(ctx.SnowPhoneGateway.request('/health'),{message:'HTTP 404'});
    await assert.rejects(ctx.SnowPhoneGateway.connect(token),{message:'HTTP 404'});
    log('wrong-process',{process:'Python',http:404,bodyBytes:0,requestId:null,client:'HTTP 404',isolatedDynamicPort:true});
  }finally{await kill(bridge);}
}finally{await kill(impostor);}
console.log('PROBE_EXIT=0');
