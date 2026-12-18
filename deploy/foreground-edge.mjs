import {listen} from './foreground.mjs';
import {EndpointPolicy} from '../server/dist/upstream.js';
import {connect} from 'node:net';
import {randomUUID} from 'node:crypto';
// Use only in an empty, network-disabled test container.
import {randomBytes,createHash} from 'node:crypto';
import {spawn,execFileSync} from 'node:child_process';
import {readdirSync,readFileSync,writeFileSync,existsSync,chmodSync} from 'node:fs';
import {createServer,request} from 'node:https';
import {request as backend} from 'node:http';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
const random=()=>randomBytes(32).toString('hex');
const pair=process.argv[3]==='pair'?JSON.parse(readFileSync(0,'utf8')):undefined;
const basic=pass=>'Basic '+Buffer.from('test:'+pass).toString('base64');
const host='edge.test',origin='https://'+host,proof=pair?.key??random(),auth=basic(pair?.password??random());
const path='/run/sp-edge/app.sock',file='/run/secrets/sp-edge';
assert(!existsSync(file)&&!existsSync(path)&&!existsSync('/state/scope'));
writeFileSync(file,proof,{flag:'wx',mode:0o400});
chmodSync('/run/sp-edge',0o750);
const env={...process.env,SP_SCOPE:'prod',SP_FOREGROUND:'chat-v1',SP_PRIVATE_MODE:'unix',SP_PRIVATE_ORIGIN:origin,HOME:'/state/home',SNOW_PHONE_BUSINESS_ROOT:'/state/business'};
const paired=process.env.SP_QWEN_LINK==='tailnet-v1';
const qwen=paired?(await import('node:http')).createServer((req,res)=>{
  assert.equal(req.headers.authorization,'Bearer synthetic-private');
  res.setHeader('content-type','application/json');
  if(req.method==='GET'&&req.url==='/v1/models')return res.end(JSON.stringify({data:[{id:'qwen3-asr-1.7b'}]}));
  assert.equal(req.url,'/v1/audio/transcriptions');
  assert.equal(req.method,'POST');
  req.resume();
  res.end(JSON.stringify({text:'Synthetic recognition'}));
}):undefined;
if(qwen)qwen.listen('/run/sp-qwen/asr.sock');
const py='python',start='deploy/start.py';
execFileSync(py,[start,'init'],{env});
let logs='';
async function boot(){
  const app=spawn(py,[start,'serve'],{env});
  for(const s of [app.stdout,app.stderr])s.on('data',b=>{logs+=b;});
  for(let i=0;i<150;i++){
    if(app.exitCode!==null)throw Error('Startup failed '+app.exitCode);
    if(existsSync(path)){await sleep(150);return app;}
    await sleep(100);
  }
  throw Error('Startup timeout');
}
const tls={key:readFileSync('/tmp/key'),cert:readFileSync('/tmp/cert')};
const real=process.argv[2]==='caddy';
let caddy;
if(real){
  const hash=execFileSync('/caddy',['hash-password','--algorithm','argon2id'],{input:Buffer.from(auth.slice(6),'base64').toString().slice(5)}).toString().trim();
  const template=readFileSync('deploy/Caddyfile.example','utf8');
  writeFileSync('/tmp/Caddyfile','{\n admin off\n persist_config off\n auto_https off\n servers {\n strict_sni_host\n }\n}\n'+template.replace('{$SP_EDGE_HOST} {','https://{$SP_EDGE_HOST} {\n tls /tmp/cert /tmp/key'),{flag:'wx'});
  caddy=spawn('/caddy',['run','--config','/tmp/Caddyfile'],{env:{...process.env,HOME:'/tmp',SP_EDGE_HOST:host,SP_EDGE_USER:'test',SP_EDGE_HASH:hash,SP_EDGE_KEY:proof,SP_EDGE_SOCKET:path}});
  for(const s of [caddy.stdout,caddy.stderr])s.on('data',b=>{logs+=b;});
  await sleep(900);
  if(caddy.exitCode!==null)throw Error('Local Caddy startup failed');
}
const edge=createServer(tls,(req,res)=>{
  if(req.headers.host!==host)return res.writeHead(403).end();
  if(req.headers.authorization!==auth)return res.writeHead(401).end();
  const headers={...req.headers};
  for(const k of Object.keys(headers))if(/^(authorization|proxy-authorization|forwarded|x-forwarded-|tailscale-|x-sp-edge)/.test(k))delete headers[k];
  headers['x-sp-edge']=proof;
  const up=backend({socketPath:path,path:req.url,method:req.method,headers,agent:false},r=>{
    res.writeHead(r.statusCode,r.headers);r.pipe(res);
  });
  up.on('error',()=>res.writeHead(502).end());
  req.pipe(up);
});
if(!real){edge.listen(0,'127.0.0.1');await once(edge,'listening');}
async function check(code,url,headers={},method='GET',direct=false,body=''){
  const r=direct?backend({socketPath:path,path:url,method,headers:{host,...headers},agent:false}):
    request({host:'127.0.0.1',servername:host,ca:tls.cert,port:real?443:edge.address().port,agent:false,path:url,method,headers:{host,authorization:auth,...headers}});
  r.end(body);
  const [res]=await once(r,'response');
  let data='';for await(const b of res)data+=b;
  assert.equal(res.statusCode,code,method+' '+url+' got '+res.statusCode);
  console.log(code,method,url);
  return {data,h:res.headers};
}
const session='/api/v1/b2/session',settings='/api/v1/b2/settings',open='/api/v1/b2/settings-session';
const same={origin,'sec-fetch-site':'same-origin','sec-fetch-mode':'same-origin','sec-fetch-dest':'empty','x-snow-phone-settings':'1'};
let app=await boot();
try{
  for(const tab of ['tcp','tcp6']){
    const listeners=readFileSync('/proc/net/'+tab,'utf8').trim().split('\n').slice(1).filter(l=>l.trim().split(/\s+/)[3]==='0A');
    assert(listeners.every(l=>real&&l.trim().split(/\s+/)[1].endsWith(':01BB')));
  }
  console.log('No TCP listeners except test TLS');
  if(pair){
    await check(401,'/',{authorization:basic(pair.otherPassword)});
    await check(403,'/',{'x-sp-edge':pair.otherKey},'GET',true);
    console.log('Cross-scope credentials refused',env.SP_SCOPE);
  }
  await check(401,'/',{authorization:''});
  await check(401,'/',{authorization:'Basic eDph'});
  await check(real?421:403,'/',{host:'other.test'});
  await check(401,'/',{authorization:'','x-sp-edge':proof,'x-forwarded-for':'127.0.0.1','tailscale-user-login':'test'});
  await check(403,'/',{},'GET',true);
  await check(403,'/',{'x-sp-edge':random()},'GET',true);
  await check(403,'/',{'x-sp-edge':proof,'x-forwarded-proto':'https'},'GET',true);
  await check(403,'/',{'x-sp-edge':proof,host:'localhost'},'GET',true);
  assert.match((await check(200,'/')).data,/openSnowPhonePage/);
  assert.ok((await check(200,'/ai/core-client.js')).data.includes(origin));
  await check(200,'/model-settings/');
  await check(404,'/api/music/qr/challenge');
  await check(401,settings,{'x-sp-edge':random(),'x-forwarded-host':'other.test','x-forwarded-for':'127.0.0.1','x-forwarded-proto':'http','tailscale-user-login':'test'});
  await check(401,settings);
  await check(403,open,{...same,origin:'https://other.test'},'POST');
  await check(403,open,{origin},'POST');
  const {h,data}=await check(200,open,same,'POST');
  const value=h['set-cookie'][0];
  for(const attr of ['Secure','HttpOnly','SameSite=Strict','Max-Age=3600'])assert(value.includes(attr));
  const cookie=value.split(';')[0],csrf=JSON.parse(data).csrf;
  assert(csrf);
  await check(200,settings,{cookie});
const mock=createServer(tls,(req,res)=>{
  function json(value){res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(value));}
  if(req.url.startsWith('/v1/text-to-speech/')){
    assert.equal(req.headers['xi-api-key'],'voice-fixture');
    return res.writeHead(200,{'content-type':'audio/mpeg'}).end('ID3x');
  }
  if(req.url==='/v1/speech-to-text'||req.url==='/v1/audio/transcriptions'){
    const compatible=req.url.includes('transcriptions');
    assert.equal(compatible?req.headers.authorization:req.headers['xi-api-key'],compatible?'Bearer remote-fixture':'voice-fixture');
    let body='';req.on('data',b=>body+=b);
    return req.on('end',()=>{assert(body.includes(compatible?'remote-model':'native-model'));json({text:'Recognized'});});
  }
  if(req.url==='/v1/images/generations'){
    assert.equal(req.headers.authorization,'Bearer image-fixture');
    return json({data:[{url:'https://edge.test/asset'}]});
  }
  if(req.url==='/asset'){
    assert.equal(req.headers.authorization,undefined);
    return res.writeHead(200,{'content-type':'image/png'}).end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aaksAAAAASUVORK5CYII=','base64'));
  }
  if(req.url==='/v1/models')return json({data:[{id:'remote-model'}]});
  assert.equal(req.headers.authorization,'Bearer api-test-fixture');
  req.resume();
  if(req.url.startsWith('/apps/')){
    return json({choices:[{finish_reason:'stop',message:{content:JSON.stringify([{name:'Example',handle:'example',bio:'Example',text:'Example',comments:[]}])}}]});
  }
  res.writeHead(200,{'content-type':'text/event-stream'});
  res.write('data: '+JSON.stringify({choices:[{delta:{content:JSON.stringify({reply:'Synthetic reply'})}}]})+'\n\n');
  res.end('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
});
mock.listen(0,'127.0.0.1');
await once(mock,'listening');
const broker=listen('/run/sp-foreground',new EndpointPolicy(async host=>[{address:host==='edge.test'?'8.8.8.8':'169.254.169.254'}]),()=>connect(mock.address().port,'127.0.0.1'));
try{
  const headers={cookie,origin,'x-snow-csrf':csrf,'content-type':'application/json'};
  const config={label:'synthetic',base:'https://edge.test/v1',model:'example',key:'api-test-fixture',protocol:'openai-compatible',parameters:{},revision:0,approveUpstream:true};
  await check(422,settings,headers,'POST',false,JSON.stringify({...config,base:'https://metadata.example/'}));
  const saved=JSON.parse((await check(200,settings,headers,'POST',false,JSON.stringify(config))).data);
  assert(!JSON.stringify(saved).includes(config.key));
  await check(200,settings+'/'+saved.id+'/activate',headers,'POST',false,JSON.stringify({revision:saved.revision}));
  const reply=await check(200,'/api/v1/b2/private-chat',headers,'POST',false,JSON.stringify({attemptId:randomUUID(),turnId:randomUUID(),stream:true,input:{current:{text:'Hello'},history:[]},context:{}}));
  assert.match(reply.h['content-type'],/event-stream/);
  assert.match(reply.data,/Synthetic reply/);
  const post=async(path,body,status=200)=>JSON.parse((await check(status,'/api/v1/b2/'+path,headers,'POST',false,JSON.stringify(body))).data);
  const base='https://edge.test/v1/';
  const native={base,key:'voice-fixture',model:'native-model',label:'tts',capability:'tts',protocol:'elevenlabs-native',voiceId:'voice',revision:0};
  const activate=(kind,id,revision)=>post(kind+'/settings/'+id+'/activate',{revision});
  const tts=await post('voice/settings',native);
  assert(!JSON.stringify(tts).includes(native.key));
  await activate('voice',tts.id,tts.revision);
  assert.equal((await post('voice/tts',{text:'Sample',attemptId:randomUUID()})).mime,'audio/mpeg');
  const stt=await post('voice/settings',{...native,label:'stt',capability:'stt',revision:2});
  await activate('voice',stt.id,stt.revision);
  const clip=()=>({attemptId:randomUUID(),mime:'audio/webm',audio:'GkXfowEC'});
  assert.equal((await post('voice/stt',clip())).text,'Recognized');
  const remote={base:base+'audio/transcriptions',key:'remote-fixture',capability:'stt',protocol:'openai-compatible-stt',revision:4};
  await post('voice/settings',{...remote,base:'https://metadata.example/',label:'blocked',model:'test'},422);
  assert.equal((await post('voice/catalog',{...remote,mode:'models'})).items[0].id,'remote-model');
  if(paired){
    const local={...remote,base:'http://127.0.0.1:8000/v1/',key:'synthetic-private'};
    const catalog=await post('voice/catalog',{...local,mode:'models'});
    assert.equal(catalog.items[0].id,'qwen3-asr-1.7b');
    assert.equal((await post('voice/stt/test',{...local,model:'qwen3-asr-1.7b',audio:clip()})).text,'Synthetic recognition');
    await post('voice/catalog',{...local,base:'http://127.0.0.1:8001/v1',mode:'models'},422);
    await post('voice/catalog',{...local,base:'http://100.70.0.1:8000/v1',mode:'models'},422);
  }else{
  await post('voice/settings',{...remote,base:'http://127.0.0.1:8000/v1/',key:undefined,model:'qwen3-asr-1.7b',label:'local'},422);
  const blocked=await post('voice/catalog',{...remote,base:'http://127.0.0.1:8000/v1/',key:undefined,mode:'models'},422);
  assert.equal(blocked.error,'voice_cloud_endpoint_required');
  }
  const savedStt=await post('voice/settings',{...remote,model:'remote-model',label:'remote'});
  const active=await activate('voice',savedStt.id,savedStt.revision);
  assert.equal(active.active.tts,tts.id);
  const changed=await check(422,'/api/v1/b2/voice/settings/'+savedStt.id,headers,'PATCH',false,
    JSON.stringify({...remote,revision:active.revision,key:undefined,model:'remote-model',base:'https://other.example/',label:'switch'}));
  assert.equal(JSON.parse(changed.data).error,'new_key_required');
  assert.equal((await post('voice/stt',clip())).text,'Recognized');
  const image=await post('image/settings',{base,model:'image-model',key:'image-fixture',protocol:'openai-compatible',revision:0,label:'image',parameters:{}});
  await activate('image',image.configs[0].id,image.revision);
  assert.match((await post('image/generate',{prompt:'Pines',attemptId:randomUUID()})).image,/^data:image\/png/);
  const rev=JSON.parse((await check(200,settings,{cookie})).data).revision;
  const apps=await post('settings',{...config,base:'https://edge.test/apps/v1/',label:'apps',revision:rev});
  await post('settings/'+apps.id+'/activate',{revision:apps.revision});
  for(const [scene,app] of Object.entries({'chat-image-scene':{dialogue:'Example'},'delivery-shops':{theme:'local',existingNames:'[]'},
    'shopping-recommendation':{categories:'food',conversation:'synthetic'},'forum-generate':{postCount:'1',replyCount:'0'},
    'forum-reply':{actorKind:'stranger',post:'Synthetic'}})){
    const output=await post('language/'+scene,{turnId:randomUUID(),attemptId:randomUUID(),stream:false,
      input:{current:{text:'Synthetic'},history:[],app},context:{}});
    assert.match(output.text,/Example/);
  }
  assert(!logs.includes(config.key));
}finally{mock.close();broker.close();}

  const {generation}=JSON.parse((await check(200,'/api/v1/business/page',{cookie})).data);
  const write={cookie,origin,'x-snow-phone-generation':generation,'x-snow-csrf':csrf,'content-type':'application/octet-stream'};
  for(const [mime,bytes] of [['image/jpeg',Buffer.from('ffd8ffd9','hex')],['audio/wav',Buffer.from('RIFF0000WAVE')]]){
    const sum=createHash('sha256').update(bytes).digest('hex');
    const url=(sha256,size=bytes.length)=>'/api/v1/business/media-upload?'+new URLSearchParams({kind:'media',mime,bytes:size,sha256});
    await check(401,url(sum),{...write,cookie:''},'PUT',false,bytes);
    await check(400,url(random()),write,'PUT',false,bytes);
    await check(400,url(sum,33554433),write,'PUT',false,bytes);
    await check(200,url(sum),write,'PUT',false,bytes);
  }
  assert(!readdirSync('/state/business',{recursive:true}).some(s=>s.endsWith('.part')));
  const large=Buffer.concat([Buffer.from('ffd8ff','hex'),Buffer.alloc(8*1024*1024),Buffer.from('ffd9','hex')]);
  await check(200,'/api/v1/business/media-upload?'+new URLSearchParams({kind:'media',mime:'image/jpeg',bytes:large.length,sha256:createHash('sha256').update(large).digest('hex')}),write,'PUT',false,large);
  const sealed=await check(500,'/api/v1/business/import',{...write,'content-type':'application/json'},'POST',false,JSON.stringify({synthetic:'a'.repeat(2*1024*1024)}));
  assert.equal(JSON.parse(sealed.data).error,'local_configuration_failed');
  await check(413,'/api/v1/b2/settings',{cookie,origin,'x-snow-csrf':csrf,'content-type':'application/json'},'POST',false,JSON.stringify({a:'a'.repeat(9000)}));
  await check(403,settings,{cookie,origin},'POST');
  await check(403,settings,{cookie,origin,'x-snow-csrf':random()},'POST');
  await check(401,settings,{cookie:cookie.split('=')[0]+'='+random()});
  await check(403,settings,{cookie,origin:'https://other.test'});
  execFileSync('node',['deploy/health.mjs'],{env});
  app.kill();await once(app,'exit');
  assert.throws(()=>execFileSync(py,[start,'check'],{env:{...env,SP_SCOPE:env.SP_SCOPE==='test'?'prod':'test'},stdio:'pipe'}),e=>e.status===1);
  app=await boot();
  await check(401,session,{cookie});
  assert(readdirSync('/state/business',{recursive:true}).some(s=>s.endsWith(createHash('sha256').update(large).digest('hex'))));
  const fresh=await check(200,open,same,'POST');
  const restored=await check(200,settings,{cookie:fresh.h['set-cookie'][0].split(';')[0]});
  assert(JSON.parse(restored.data).activeId);
  const freshHeaders={cookie:fresh.h['set-cookie'][0].split(';')[0]};
  const voiceState=JSON.parse((await check(200,'/api/v1/b2/voice/settings',freshHeaders)).data);
  assert.equal(voiceState.configs.find(c=>c.id===voiceState.active.stt).model,'remote-model');
  assert.equal(voiceState.configs.find(c=>c.id===voiceState.active.tts).model,'native-model');
  assert(JSON.parse((await check(200,'/api/v1/b2/image/settings',freshHeaders)).data).activeId);
  for(const key of [auth,proof,csrf,cookie,...(pair?[pair.password,pair.otherPassword,pair.otherKey]:[])])assert(!logs.includes(key));
  console.log(real?'HTTPS Caddy PASS':'HTTPS mock PASS');
}finally{
  qwen?.close();
  if(real)caddy.kill();else edge.close();if(app.exitCode===null)app.kill();
}
