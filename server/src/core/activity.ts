import {request} from 'node:http';
import {randomUUID} from 'node:crypto';
import {lstatSync,realpathSync} from 'node:fs';
import {dirname} from 'node:path';
import type {FastifyInstance} from 'fastify';
import type {LocalAccess} from '../security.ts';
import {fail} from '../contracts.ts';

export function registerActivity(app:FastifyInstance,access:LocalAccess,origin:string,socketPath:string){
 const dir=dirname(socketPath),s=lstatSync(dir);
 if(!s.isDirectory()||realpathSync(dir)!==dir||s.uid!==process.getuid?.()||(s.mode&0o777)!==0o700)
  throw Error('Unsafe activity directory');
 function emit(id:string,type:string,seq?:number){
  const file=lstatSync(socketPath);
  if(!file.isSocket()||file.uid!==s.uid||(file.mode&0o777)!==0o600)return fail(503,'activity_unavailable');
  return new Promise<void>((ok,no)=>{
   const req=request({socketPath,method:'POST',path:'/event',agent:false,timeout:1200},res=>{
    res.resume();res.on('error',no);
    res.once('end',()=>res.statusCode===204?ok():no(Error('Activity refused')));
   });
   req.on('timeout',()=>req.destroy(Error('Activity timeout')));req.on('error',no);
   req.end(JSON.stringify({id,type,seq}));
  });
 }
 const owners=new Map<string,{owner?:string;seq:number;seen:number}>();
 app.post('/api/v1/b2/page-activity',{bodyLimit:192},async(req,reply)=>{
  if(req.headers.origin!==origin)return fail(403,'origin_forbidden');
  const owner=access.authorizedSession(req).id;
  const {id,type,seq}=(req.body??{}) as {id:string,type:string,seq:number};
  const page=owners.get(id);
  if(type==='sync'&&typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id)&&Number.isSafeInteger(seq)&&seq>0){
   // A new authenticated session gets its own admission. Never take over the previous page.
   if(page&&(!page.owner||page.owner===owner)){
    const next=page.seq+1;
    owners.set(id,{owner,seq:next,seen:Date.now()});
    try{await emit(id,'beat',next);return {id,seq:next}}
    catch{owners.delete(id)}
   }
   const fresh=await admit();
   owners.set(fresh,{owner,seq:0,seen:Date.now()});
   return {id:fresh,seq:0};
  }
  if(!page||!Number.isSafeInteger(seq)||seq!==page.seq+1||!['beat','close'].includes(type)||(page.owner&&page.owner!==owner))
   return fail(403,'activity_denied');
  if(type==='close')owners.delete(id);else owners.set(id,{owner,seq,seen:Date.now()});
  await emit(id,type,seq);return reply.code(204).send();
 });
 return admit;
 async function admit(){
  const now=Date.now();
  if([...owners.values()].every(page=>now-page.seen>=300000))owners.clear();
  if(owners.size>=64)return fail(503,'activity_unavailable');
  const id=randomUUID();await emit(id,'open');owners.set(id,{seq:0,seen:Date.now()});return id;
 };
}
