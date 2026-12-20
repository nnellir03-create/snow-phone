import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import {parse} from '../contracts.ts';
import type {LocalAccess} from '../security.ts';
import type {AppsRepository} from './apps-repository.ts';
import type {ProfileService} from './profile-service.ts';
import {validId} from './conversation-import.ts';

const id=z.string().refine(validId);
const revision=z.number().int().min(0).max(Number.MAX_SAFE_INTEGER-1);
const value=z.record(z.string(),z.unknown());
const messages=z.array(z.strictObject({role:id,id,value})).max(16);
export const command=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('edit'),kind:z.enum(['note','worldbook','playlist','app']),id,revision,role:id.optional(),value:z.json(),remove:z.boolean().optional()}),
  z.strictObject({action:z.literal('checkout'),domain:z.enum(['shopping','takeout']),id,role:id.optional(),value,walletRevision:revision,
    cart:z.strictObject({revision,ids:z.array(id).max(500)}).optional(),messages}).refine(body=>body.domain==='shopping'&&body.value.payment!=='character'?!!body.cart:body.cart===undefined),
  z.strictObject({action:z.literal('order'),id,revision,value,messages}),
  z.strictObject({action:z.literal('settle-salary'),revision}),
  z.strictObject({action:z.literal('ledger'),revision,value,messages})
]);

export function registerAppsRoutes(app:FastifyInstance,access:LocalAccess,service:ProfileService,repo:AppsRepository,mediaEnabled:boolean){
  const prefix='/api/v1/business';
  const write=z.strictObject({operationId:z.uuid(),command});
  app.get(prefix+'/remaining-apps',req=>{access.authorize(req);return repo.read();});
  app.put(prefix+'/remaining-apps',{bodyLimit:8*1024*1024},req=>{
    access.authorize(req);
    const body=parse(write,req.body);
    return repo.apply(body.operationId,body.command);
  });
  app.post(prefix+'/apps-import',{bodyLimit:64*1024*1024},req=>{
    access.authorize(req);
    return service.import(req.body,()=>access.authorize(req),true,true,true,mediaEnabled,true);
  });
}
