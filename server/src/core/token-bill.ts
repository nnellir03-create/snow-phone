import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {fail,parse} from '../contracts.ts';
import type {LocalAccess} from '../security.ts';
import {failure,mediaPurposes,type Options,type Source,type TokenBill} from '../b2/token-bill.ts';
export {TokenBill,BillTask,BillRound,readCounters} from '../b2/token-bill.ts';

const report=z.strictObject({task:z.uuid(),outcome:z.enum(['saved','save_failed','discarded','invalid']),reason:failure.optional()})
  .refine(r=>r.reason===undefined||r.outcome==='save_failed');

export function mediaBill(req:FastifyRequest,scene:keyof typeof mediaPurposes):Options{
  const purpose=mediaPurposes[scene].find(name=>name===req.headers['x-sp-bill-purpose']);
  const source=req.routeOptions.url?.endsWith('/test')?'test':billSource(req,scene);
  return {id:req.id,role:billRole(req),source,purpose};
}
export function billRole(req:FastifyRequest){
  const role=req.headers['x-sp-bill-role'];
  if(typeof role==='string'&&role.length<1536)try{return decodeURIComponent(role);}catch{/* Drop invalid metadata. */}
}
export function billSource(req:FastifyRequest,scene:string):Source{
  const source=req.headers['x-sp-bill-source'];
  if(scene==='character-schedule'||scene==='character-diary'){
    return source==='manual'||source==='mcp'?source:'automatic';
  }
  if(source==='test'||source==='chat'||source==='mcp')return source;
  return scene==='private-chat'?'chat':'app';
}

export function registerTokenBill(app:FastifyInstance,access:LocalAccess,active:(req:FastifyRequest)=>boolean,bill:TokenBill){
  const authorize=(req:FastifyRequest)=>{
    access.authorize(req);
    if(!active(req))return fail(401,'session_required');
  };
  app.get('/api/v1/b2/token-bill',async req=>{
    authorize(req);
    return {rows:bill.list()};
  });
  app.post('/api/v1/b2/token-bill/result',async req=>{
    authorize(req);
    const body=parse(report,req.body);
    return {updated:bill.result(body.task,body.outcome,true,body.reason)};
  });
}
