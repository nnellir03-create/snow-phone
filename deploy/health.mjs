import {createHmac} from 'node:crypto';
import {request} from 'node:http';
import {readFileSync} from 'node:fs';
if(process.env.SP_PRIVATE_MODE==='unix'){
  const timer=setTimeout(()=>process.exit(1),4000);
  const key=readFileSync('/run/secrets/sp-edge','utf8').trim();
  request({socketPath:'/run/sp-edge/app.sock',headers:{
    Host:new URL(process.env.SP_PRIVATE_ORIGIN).host,
    'X-SP-Edge':key,
    ...(process.env.SP_PAGE_ACTIVITY==='unix'?{'X-SP-Health':createHmac('sha256',key).update('SnowPhone Health v1').digest('hex')}:{})
  }},res=>{
    let body='';
    res.setEncoding('utf8').on('data',s=>{body+=s;}).on('end',()=>{
      clearTimeout(timer);
      if(res.statusCode!==200||!body.includes('openSnowPhonePage('))process.exitCode=1;
    });
  }).on('error',()=>process.exit(1)).end();
}else{
  const res=await fetch('http://127.0.0.1:8765/',{redirect:'error',signal:AbortSignal.timeout(4000)});
  if(res.status!==200||!(await res.text()).includes('openSnowPhonePage('))process.exitCode=1;
}
