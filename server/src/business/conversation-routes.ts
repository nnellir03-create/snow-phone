import {z} from 'zod';
import type {FastifyInstance} from 'fastify';
import {parse,fail} from '../contracts.ts';
import type {LocalAccess} from '../security.ts';
import type {ProfileService} from './profile-service.ts';
import type {ConversationRepository} from './conversation-repository.ts';
import {validId} from './conversation-import.ts';

const id=z.string().refine(validId);
const profile=z.record(z.string(),z.unknown());
const number=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER-1);
const ref=z.strictObject({id,revision:number.min(1)});
const row=z.strictObject({id,profile});
const messages=z.array(row).min(1).max(100);
const page=z.strictObject({role:id,limit:z.coerce.number().int().min(1).max(100).default(50),after:z.string().max(4096).optional()});
const callCursor=z.strictObject({ordinal:number,id});
const messageCursor=callCursor.extend({bubble:number});
const messageCommands=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('withdraw'),targets:z.array(ref).min(1)}),
  z.strictObject({action:z.literal('agent-reply'),receipt:z.uuid(),source:ref,withdraw:z.array(ref),
    messages:z.array(row).max(100),replaces:z.array(ref).min(1).max(100).optional()}),
  z.strictObject({action:z.literal('append'),messages,source:ref.optional()}),
  z.strictObject({action:z.literal('regenerate'),messages,source:ref,replaces:z.array(ref).min(1).max(100)}),
  z.strictObject({action:z.literal('edit'),target:ref,patch:profile}),
  z.strictObject({action:z.literal('delete'),target:ref}),
  z.strictObject({action:z.literal('remember'),target:ref,remembered:z.boolean()})
]);
const scope=z.strictObject({role:id,operationId:z.uuid()});
export const write=scope.extend({command:messageCommands});
export const call=scope.extend({id,profile,turns:z.array(row).max(2000),endMessage:row.optional()});
function cursor<T>(schema:z.ZodType<T>,value:string|undefined){
  if(value===undefined)return undefined;
  let decoded:unknown;
  try{decoded=JSON.parse(value);}catch{}
  return parse(schema,decoded);
}

export function registerAccountHistory(app:FastifyInstance,access:LocalAccess,repo:ConversationRepository,
    active:(req:import('fastify').FastifyRequest)=>boolean){
  app.get('/api/v1/business/archived-messages',req=>{
    access.authorize(req);
    if(!active(req))return fail(401,'session_required');
    const {role,limit,after}=parse(page,req.query);
    return repo.archivedMessages(role,limit,cursor(messageCursor,after));
  });
}

export function registerConversationRoutes(app:FastifyInstance,access:LocalAccess,
    service:ProfileService,repo:ConversationRepository){
  const prefix='/api/v1/business';
  app.post(prefix+'/conversation-import',{bodyLimit:48*1024*1024},req=>{
    access.authorize(req);
    return service.import(req.body,()=>access.authorize(req),true);
  });
  app.get(prefix+'/messages',req=>{
    access.authorize(req);
    const {role,limit,after}=parse(page,req.query);
    return repo.list(role,limit,cursor(messageCursor,after));
  });
  app.get(prefix+'/message',req=>{
    access.authorize(req);
    const query=parse(z.strictObject({role:id,id}),req.query);
    return repo.get(query.role,query.id);
  });
  app.put(prefix+'/messages',{bodyLimit:16*1024*1024},req=>{
    access.authorize(req);
    const {role,operationId,command}=parse(write,req.body);
    return repo.saveMessages(role,operationId,command,{session:access.authorizedSession(req).id});
  });
  app.get(prefix+'/calls',req=>{
    access.authorize(req);
    const {role,limit,after}=parse(page,req.query);
    return repo.calls(role,limit,cursor(callCursor,after));
  });
  app.put(prefix+'/calls',{bodyLimit:16*1024*1024},req=>{
    access.authorize(req);
    const {role,operationId,id,profile,turns,endMessage}=parse(call,req.body);
    return repo.saveCall(role,operationId,id,profile,turns,endMessage);
  });
}
