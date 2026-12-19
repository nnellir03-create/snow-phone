import {z} from 'zod';
import type {FastifyInstance} from 'fastify';
import type {BrowserToolBridge} from '../core/browser-tool-bridge.ts';
import {parse} from '../contracts.ts';
import type {LocalAccess} from '../security.ts';
import {appToolReference,type AppToolPolicy} from '../core/app-tool-policy.ts';
import {validId} from './conversation-import.ts';
import type {ProfileService} from './profile-service.ts';
import type {SocialRepository} from './social-repository.ts';

const id=z.string().refine(validId);
const value=z.record(z.string(),z.unknown());
const version=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER-1);
const operation=z.strictObject({operationId:z.uuid()});
const query=z.strictObject({role:id.optional()});
export const moment=operation.extend({id,expectedRevision:version,value:value.optional(),
  action:z.enum(['save','delete','like','comment','remove-comment']),
  commentId:id.optional(),parentId:id.optional(),role:id.optional(),enabled:z.boolean().optional()});
const share=z.strictObject({role:id,id,message:value});
export const forum=operation.extend({expectedRevision:version,value,share:share.optional()});
const forumTool=forum.extend({reference:appToolReference,connectionId:z.uuid()});
const toolRead=z.strictObject({connectionId:z.uuid().optional(),operationId:z.uuid().optional(),reference:appToolReference,tool:z.enum(['use_x_forum','get_garden_status','get_garden_tasks'])});
export const interaction=operation.extend({id,role:id.nullable(),expectedRevision:version,value:value.optional(),remove:z.boolean().optional(),
  domain:z.enum(['couple','keepsake','social-settings','reel-save'])});

export function registerSocialRoutes(app:FastifyInstance,access:LocalAccess,profile:ProfileService,
    repo:SocialRepository,policy:AppToolPolicy,bridge:BrowserToolBridge){
  const prefix='/api/v1/business';
  app.post(prefix+'/social-import',{bodyLimit:48*1024*1024},req=>{
    access.authorize(req);
    return profile.import(req.body,()=>access.authorize(req),true,true,true);
  });
  app.get(prefix+'/social',req=>{
    access.authorize(req);
    return repo.read(parse(query,req.query).role);
  });
  app.put(prefix+'/social-moment',{bodyLimit:12*1024*1024},req=>{
    access.authorize(req);
    const {operationId,...command}=parse(moment,req.body);
    return repo.saveMoment(operationId,command);
  });
  app.put(prefix+'/social-forum',{bodyLimit:32*1024*1024},req=>{
    access.authorize(req);
    const {operationId,...command}=parse(forum,req.body);
    return repo.saveForum(operationId,command);
  });
  app.put(prefix+'/social-interaction',{bodyLimit:16*1024*1024},req=>{
    access.authorize(req);
    const {operationId,...command}=parse(interaction,req.body);
    return repo.saveRecord(operationId,command);
  });
  app.post(prefix+'/social-tool-read',req=>{
    const owner=access.authorizedSession(req);
    const {reference,tool,connectionId,operationId}=parse(toolRead,req.body);
    bridge.authorizeSocialRead(owner,reference,tool,connectionId,operationId);
    return repo.read(reference.roleRef,tool==='use_x_forum'?'forum':'garden');
  });
  app.put(prefix+'/social-forum-tool',{bodyLimit:32*1024*1024},req=>{
    const owner=access.authorizedSession(req);
    const {operationId,reference,connectionId,...command}=parse(forumTool,req.body);
    return repo.saveForum(operationId,command,bridge.forumCommand(owner,connectionId,operationId,reference));
  });
}
