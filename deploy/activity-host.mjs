import {createServer} from 'node:http';
import {publish} from './private-control.mjs';
import {pages,activity} from './activity.mjs';
export function listener(event){
 return createServer({requestTimeout:1500,headersTimeout:1500,maxHeaderSize:2048},async(req,res)=>{
  try{
   if(req.url!=='/event'||req.method!=='POST')throw Error();
   let data='';
   for await(const chunk of req){data+=chunk;if(data.length>192)throw Error()}
   const {id,type,seq}=JSON.parse(data);
   event(id,type,seq);res.writeHead(204).end();
  }catch{res.writeHead(403).end()}
 });
}
// Use only for a new epoch after a separately authorized, drained stop.
// Offline roles require an explicit signed list and a complete page observation.
export function monitor(trust,signed,key,serial){
 const o=signed.body;
 const foregroundOnly=o.foreground===true&&o.policy.tasks.length===0&&Object.keys(o.policy.roles).length===0;
 const source=pages(o.seal.floor,serial,trust.operator,foregroundOnly);
 if(!Number.isSafeInteger(serial)||serial<1)throw Error('Missing journal watermark');
 let timer,broken=false,last=0;
 function pulse(){
  try{
   const stamp=Date.now();
   if(broken||stamp<=last)throw Error('Stale clock');
   const packet=activity(source,key,trust.operator,signed,stamp);
   if(packet)publish(trust,signed,packet,false,stamp);
   last=stamp;
  }catch(error){broken=true;clearInterval(timer);throw error}
 }
 const wire=listener((id,type,seq)=>{
  try{
   if(broken)throw Error('Stopped');
   source.event(id,type,Date.now(),seq);
   if(type!=='beat')pulse();
   timer??=setInterval(()=>{try{pulse()}catch{wire.close()}},1500);
  }catch(error){broken=true;clearInterval(timer);throw error}
 });
 wire.on('close',()=>{clearInterval(timer);broken=true});
 return {wire,challenge:source.challenge,reconcile:packet=>source.reconcile(packet)};
}
