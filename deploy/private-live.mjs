// Run inside the isolated Linux test container only. No source test is edited on disk.
import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash,X509Certificate} from 'node:crypto';
const pin=createHash('sha256').update(new X509Certificate(readFileSync('/tmp/cert')).publicKey.export({type:'spki',format:'der'})).digest('base64');
const tools=process.argv[2]==='tools';
const test=readFileSync(tools?'server/tests/browser-tool-bridge.test.mjs':'server/tests/memory-live.mjs','utf8');
function change(a,b){
  if(!source.includes(a))throw Error('Missing fixture hook');
  source=source.replace(a,()=>b);
}
let source=test;
change('const app=createCore({port,',`
  const proxy=privateProxy({SP_PRIVATE_MODE:'unix',SP_SCOPE:'test',SP_PRIVATE_ORIGIN:'https://edge.test'});
  const app=createCore({proxy,port,`);
change("const "+(tools?'address':'origin')+"=await app.listen({host:'127.0.0.1',port});",`
  await app.listen({path:proxy.path});proxy.ready();
  const ${tools?'address':'origin'}='https://edge.test';
  const edge=makeEdge({key:read('/tmp/key'),cert:read('/tmp/cert')},(req,res)=>{
    if(req.headers.host!=='edge.test'||req.headers.authorization!==basic)return res.writeHead(401).end();
    const headers={...req.headers,'x-sp-edge':secret};
    delete headers.authorization;
    const up=send({socketPath:proxy.path,path:req.url,method:req.method,headers,agent:false},r=>{
      res.writeHead(r.statusCode,r.headers);r.pipe(res);
    });
    up.on('error',()=>res.destroy());req.pipe(up);
  });
  await new Promise(resolve=>edge.listen(443,'127.0.0.1',resolve));
  t.after(()=>{edge.closeAllConnections();edge.close();});`);
if(tools){
  change("const common={origin:address","const common={connection:'close',authorization:basic,origin:address");
  change("address+root+'/session',{method:'POST',headers:{...common,authorization:'Bearer '+bootstrap}", "address+root+'/settings-session',{mode:'same-origin',method:'POST',headers:{...common,'sec-fetch-site':'same-origin','sec-fetch-mode':'same-origin','sec-fetch-dest':'empty','x-snow-phone-settings':'1'}");
  change('outbound.push(JSON.parse(request.body));',"assert(!JSON.stringify([request.body,Array.from(new Headers(request.headers))]).includes(secret));assert(!JSON.stringify([request.body,Array.from(new Headers(request.headers))]).includes(basic));outbound.push(JSON.parse(request.body));");
}else{
change('await chromium.launch();',"await chromium.launch({args:['--ignore-certificate-errors-spki-list="+pin+"']});");
change('browser.newPage({viewport:',"browser.newPage({extraHTTPHeaders:{Authorization:basic},viewport:");
change('const body=JSON.parse(request.body);',`
      if(JSON.stringify([request.body,Array.from(new Headers(request.headers))]).includes(secret)||
         JSON.stringify([request.body,Array.from(new Headers(request.headers))]).includes(basic))throw Error('Unexpected credentials');
      const body=JSON.parse(request.body);`);
}
const fixture='server/tests/edge-live.mjs';
writeFileSync(fixture,`
import {privateProxy} from '../dist/core/private-proxy.js';
import {createServer as makeEdge} from 'node:https';
import {request as send} from 'node:http';
import {readFileSync as read,writeFileSync as write} from 'node:fs';
import {randomBytes} from 'node:crypto';
const secret=randomBytes(32).toString('hex');
const basic='Basic '+Buffer.from('test:'+randomBytes(32).toString('hex')).toString('base64');
write('/run/secrets/sp-edge',secret,{mode:0o400,flag:'wx'});
`+source,{flag:'wx'});
execFileSync(process.execPath,['--test',...(tools?['--test-name-pattern=bridge resolves out-of-order']:[]),fixture],{stdio:'inherit',env:{...process.env,NODE_EXTRA_CA_CERTS:'/tmp/cert'}});
