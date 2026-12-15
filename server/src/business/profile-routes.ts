import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import type {LocalAccess} from '../security.ts';
import {registerConversationRoutes} from './conversation-routes.ts';
import {registerLifeRoutes} from './life-routes.ts';
import {registerSocialRoutes} from './social-routes.ts';
import type {BrowserToolBridge} from '../core/browser-tool-bridge.ts';
import type {AppToolPolicy} from '../core/app-tool-policy.ts';
import {registerAppsRoutes} from './apps-routes.ts';
import {registerLibraryRoutes} from './library-routes.ts';
import {parse} from '../contracts.ts';
import {ProfileRepository} from './profile-repository.ts';
import {ProfileService,validLegacyId} from './profile-service.ts';

const write=z.strictObject({expectedRevision:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER-1),operationId:z.uuid(),
  profile:z.record(z.string(),z.unknown())});
const roleWrite=write.extend({id:z.string().refine(validLegacyId)});

export function registerBusinessProfiles(app:FastifyInstance,access:LocalAccess,repo:ProfileRepository,policy:AppToolPolicy,bridge:BrowserToolBridge){
  const prefix='/api/v1/business';
  const service=new ProfileService(repo);
  registerConversationRoutes(app,access,service,repo.conversations);
  registerLifeRoutes(app,access,service,repo.life);
  registerSocialRoutes(app,access,service,repo.social,policy,bridge);
  registerAppsRoutes(app,access,service,repo.apps,Boolean(repo.library));
  if(repo.library)registerLibraryRoutes(app,access,service,repo.library);
  app.addHook('onClose',async()=>repo.close());
  app.get(prefix+'/profiles',req=>{access.authorize(req);return service.read();});
  app.post(prefix+'/import',{bodyLimit:48*1024*1024},req=>{
    access.authorize(req);
    return service.import(req.body,()=>access.authorize(req));
  });
  app.put(prefix+'/user',{bodyLimit:8*1024*1024},req=>{
    access.authorize(req);
    const body=parse(write,req.body);
    return service.save('user','user',body.expectedRevision,body.profile,body.operationId);
  });
  app.put(prefix+'/roles',{bodyLimit:8*1024*1024},req=>{
    access.authorize(req);
    const {id,expectedRevision,profile,operationId}=parse(roleWrite,req.body);
    return service.save('char',id,expectedRevision,profile,operationId);
  });
}
