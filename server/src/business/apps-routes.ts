import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import {parse} from '../contracts.ts';
import type {LocalAccess} from '../security.ts';
import type {AppsRepository} from './apps-repository.ts';
import {id,revision,payload as value} from './route-fields.ts';

const messages=z.array(z.strictObject({role:id,id,value})).max(16);
const command=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('edit'),kind:z.enum(['note','worldbook','playlist','app']),id,revision,role:id.optional(),value:z.json(),remove:z.boolean().optional()}),
  z.strictObject({action:z.literal('checkout'),domain:z.enum(['shopping','takeout']),id,role:id.optional(),value,walletRevision:revision,
    cart:z.strictObject({revision,ids:z.array(id).max(500)}).optional(),messages}).refine(body=>body.domain==='shopping'&&body.value.payment!=='character'?!!body.cart:body.cart===undefined),
  z.strictObject({action:z.literal('order'),id,revision,value,messages}),
  z.strictObject({action:z.literal('settle-salary'),revision}),
  z.strictObject({action:z.literal('ledger'),revision,value,messages})
]);

export const appWrite=z.strictObject({operationId:z.uuid(),command});

export function registerAppsRoutes(app:FastifyInstance,access:LocalAccess,repo:AppsRepository){
  const prefix='/api/v1/business';
  app.get(prefix+'/remaining-apps',req=>{
    access.authorize(req);
    const {view}=parse(z.object({view:z.literal('desktop').optional()}),req.query);
    return repo.read(view==='desktop');
  });
  app.put(prefix+'/remaining-apps',{bodyLimit:8*1024*1024},req=>{
    access.authorize(req);
    const body=parse(appWrite,req.body);
    return repo.apply(body.operationId,body.command);
  });
}
