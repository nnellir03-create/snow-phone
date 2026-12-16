import {z} from 'zod';
import type {FastifyInstance} from 'fastify';
import {parse} from '../contracts.ts';
import type {LocalAccess} from '../security.ts';
import {validId} from './conversation-import.ts';
import {lifeDomains} from './life-import.ts';
import type {LifeRepository} from './life-repository.ts';
import type {ProfileService} from './profile-service.ts';

const id=z.string().refine(validId);
const payload=z.record(z.string(),z.unknown());
const change=z.strictObject({
  domain:z.enum([...lifeDomains,'insights']),
  id,role:id.nullable(),expectedRevision:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER-1),
  action:z.enum(['save','delete']),payload:payload.optional()
});
const consumed=z.strictObject({day:z.string().regex(/^\d{4}-\d\d-\d\d$/),
  field:z.enum(['waterCups','mealsLogged','steps']),value:z.number().int().min(0).max(999999)});
export const mutation=z.strictObject({operationId:z.uuid(),changes:z.array(change).max(100),
  habitReport:z.strictObject({role:id,id,message:payload,consumed:z.array(consumed).min(1).max(42)}).optional()
}).refine(value=>value.changes.length>0||value.habitReport!==undefined);
const query=z.strictObject({role:id.optional(),view:z.enum(['all','calendar','activity','chat']).optional()});

export function registerLifeRoutes(app:FastifyInstance,access:LocalAccess,profile:ProfileService,repo:LifeRepository){
  const prefix='/api/v1/business';
  app.post(prefix+'/character-life-import',{bodyLimit:48*1024*1024},req=>{
    access.authorize(req);
    return profile.import(req.body,()=>access.authorize(req),true,true);
  });
  app.get(prefix+'/character-life',req=>{
    access.authorize(req);
    const {role,view}=parse(query,req.query);
    return repo.read(role,view);
  });
  app.put(prefix+'/character-life',{bodyLimit:8*1024*1024},req=>{
    access.authorize(req);
    const {operationId,changes,habitReport}=parse(mutation,req.body);
    return repo.fromPage(operationId,changes,habitReport);
  });
}
