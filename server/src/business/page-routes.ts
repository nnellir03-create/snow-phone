import {checkContactNote} from './contact-receipt.ts';
import type {RoleToolReceipt} from './role-tool-receipt.ts';
import type {CheckinSources} from './wake-repository.ts';
import {createHash} from 'node:crypto';
import {fingerprint,mediaSlots,prepareCandidate,type MediaCandidate} from './library-import.ts';
import {bookMime,type MediaObject} from './media-files.ts';
import {z} from 'zod';
import type {FastifyInstance} from 'fastify';
import type {LocalAccess} from '../security.ts';
import {fail,parse} from '../contracts.ts';
import {appWrite} from './apps-routes.ts';
import {write,call} from './conversation-routes.ts';
import {moment,forum,interaction} from './social-routes.ts';
import {mutation} from './life-routes.ts';
import {id,payload} from './route-fields.ts';
import {ProfileService} from './profile-service.ts';
import type {ProfileRepository} from './profile-repository.ts';

const profile=z.strictObject({id,kind:z.enum(['user','char']),
  expectedRevision:z.number().int().nonnegative(),profile:payload,operationId:z.uuid()});
const changes=z.discriminatedUnion('type',[
  z.strictObject({type:z.literal('archive'),body:z.strictObject({operationId:z.uuid(),value:payload})}),
  z.strictObject({type:z.literal('book'),body:z.strictObject({operationId:z.uuid(),id,text:z.string().min(1),book:payload})}),
  z.strictObject({type:z.literal('profile'),body:profile}),
  z.strictObject({type:z.literal('turn'),body:z.strictObject({operationId:z.uuid(),role:z.string().min(1),turnId:z.string().min(1).max(256),
    target:z.strictObject({id:z.string().min(1),revision:z.number().int().positive()})})}),
  z.strictObject({type:z.literal('messages'),body:write}),
  z.strictObject({type:z.literal('call'),body:call}),
  z.strictObject({type:z.literal('life'),body:mutation}),
  z.strictObject({type:z.literal('moment'),body:moment}),
  z.strictObject({type:z.literal('forum'),body:forum}),
  z.strictObject({type:z.literal('interaction'),body:interaction}),
  z.strictObject({type:z.literal('note-order'),body:z.strictObject({operationId:z.uuid(),ids:z.array(z.string())})}),
  z.strictObject({type:z.literal('app'),body:appWrite})
]);
export type PageChange=z.infer<typeof changes>;
type Owner=ReturnType<LocalAccess['authorizedSession']>;
interface PageTools {
  stagePage(owner:Owner,id:string,changes:PageChange[]):ReturnType<NonNullable<RoleToolReceipt['stage']>>;
  allowSignedNote(owner:Owner,turnId:string,note:Record<string,unknown>):boolean;
}

const envelope=z.strictObject({generation:z.uuid(),sequence:z.number().int().nonnegative(),toolOperation:z.uuid().optional(),gardenVisit:z.uuid().optional(),
  changes:z.array(changes).min(1).max(500)});

// Idle notes are created only alongside one new proactive message. Ordinary edits to
// saved notes (revision > 0) continue through the existing app rules.
function contactWrite(batch:z.infer<typeof envelope>){
  for(const item of batch.changes){
    if(item.type!=='app')continue;
    const cmd=item.body.command;
    if(cmd.action!=='edit'||cmd.kind!=='note'||cmd.revision!==0)continue;
    const value=cmd.value;
    if(!value||typeof value!=='object'||Array.isArray(value)||value.source!=='idle')continue;
    const messages=batch.changes.filter(entry=>entry.type==='messages');
    const body=messages[0]?.body;
    if(cmd.remove||cmd.role!==undefined||cmd.id!==value.id||messages.length!==1||
        !body||body.role!==value.authorRole||body.command.action!=='append'||body.command.source||
        body.command.messages.length!==1||
        batch.changes.some(entry=>entry!==item&&entry.type!=='messages'&&entry.type!=='note-order'))
      return fail(403,'app_tool_permission_denied');
    const {id,profile}=body.command.messages[0]!;
    if(id!==cmd.id||profile.id!==id||profile.role!==body.role||profile.author!=='char'||
        profile.kind!=='proactive'||profile.revoked||typeof profile.text!=='string'||!profile.text.trim())
      return fail(403,'app_tool_permission_denied');
    return {item,value};
  }
}

export function registerPageRoutes(app:FastifyInstance,access:LocalAccess,repo:ProfileRepository,bridge:PageTools,
  consumeGarden?:(id:string,session:string,role:string,value:unknown)=>boolean,confirmGarden?:(id:string)=>void){
  const service=new ProfileService(repo);
  const route='/api/v1/business/page';
  app.get(route,req=>{access.authorize(req);return repo.pageHead();});
  app.get(route+'-receipt',req=>{
    access.authorize(req);
    const {id}=parse(z.strictObject({id:z.uuid()}),req.query);
    return {receipt:repo.pageReceipt(id)};
  });
  app.put(route,{bodyLimit:32*1024*1024},async (req,reply)=>{
    access.authorize(req);
    const batch=parse(envelope,req.body);
    if(repo.watermark()?.generation!==batch.generation)return fail(409,'business_generation_conflict');
    const contact=contactWrite(batch);
    const key=batch.changes[0]!.body.operationId;
    const digest=createHash('sha256').update(JSON.stringify(req.body)).digest('hex');
    const replay=()=>{
      const receipt=repo.pageReceipt(key);
      if(receipt&&(contact||receipt.digest!==digest))return fail(409,'business_operation_conflict');
      return receipt;
    };
    const prior=replay();
    if(prior)return prior;
    const library=repo.library!;
    const staged=new Map<string,MediaCandidate>();
    const books=new Map<string,MediaObject>();
    for(const item of batch.changes){
      if(item.type==='book'){
        if(typeof item.body.book.title!=='string'||!item.body.book.title.trim()||Object.hasOwn(item.body.book,'text'))
          return fail(400,'business_book_metadata_invalid');
        books.set(item.body.operationId,await library.files.publishBytes(Buffer.from(item.body.text,'utf16le'),bookMime));
      }
      for(const slot of mediaSlots(item.body)){
        if(typeof slot.value==='string'&&!slot.value.startsWith('data:'))continue;
        if(typeof slot.value==='object'&&/^(?:snow-phone|nellie)-media:/.test(String((slot.value as {base64:string}).base64)))continue;
        const candidate=await prepareCandidate(library.files,slot.value);
        if(!candidate.file)return fail(400,'business_media_type_invalid');
        staged.set(fingerprint(slot.value),candidate);
      }
    }
    access.authorize(req);
    const chatCommits:(()=>void)[]=[];
    let consume:(()=>void)|undefined;
    let gardenCommit:string|undefined;
    const result=repo.transaction(()=>{
      const existing=replay();
      if(existing)return existing;
      const head=repo.pageHead();
      if(!head||head.generation!==batch.generation||head.sequence!==batch.sequence)
        return fail(409,'business_generation_conflict');
      if(batch.gardenVisit){
        const row=batch.changes[0]!;
        if(batch.toolOperation||batch.changes.length!==1||row.type!=='interaction'||row.body.domain!=='couple'||
           !row.body.role||row.body.role!==row.body.id||row.body.remove||
           !z.object({dream:z.object({lastVisit:z.literal(batch.gardenVisit)})}).safeParse(row.body.value?.garden).success||
           !consumeGarden?.(batch.gardenVisit,access.authorizedSession(req).id,row.body.role,row.body.value))
          return fail(409,'tool_result_invalid');
        gardenCommit=batch.gardenVisit;
      }
      if(contact)consume=checkContactNote(repo,access.authorizedSession(req).id,contact.value);
      const tool=batch.toolOperation?bridge.stagePage(access.authorizedSession(req),batch.toolOperation,batch.changes):undefined;
      const sources:CheckinSources=new Map();
      for(const item of batch.changes){
        const id=item.body.operationId;
        switch(item.type){
          case 'archive':
            if(typeof item.body.value.feature==='string'&&item.body.value.feature.startsWith('character-')&&
              repo.dailyManaged(item.body.value.feature.slice(10)))return fail(409,'daily_managed');
            library.appendArchive(id,item.body.value);break;
          case 'book':library.createBook(id,item.body.id,item.body.book,books.get(id)!);break;
          case 'profile':{
            const body=item.body;
            if(body.kind==='user'&&body.id!=='user')return fail(400,'business_profile_invalid');
            service.save(body.kind,body.id,body.expectedRevision,body.profile,id);
            break;
          }
          case 'note-order':repo.apps.orderNotes(item.body.ids);break;
          case 'app':{
            const saved=repo.apps.apply(id,item.body.command,contact?.item===item?'wake':
              (turn,note)=>bridge.allowSignedNote(access.authorizedSession(req),turn,note));
            if(contact&&saved.replayed)return fail(409,'business_operation_conflict');
            break;
          }
          case 'turn':repo.conversations.bindUserTurn(item.body.role,id,item.body.target,item.body.turnId);break;
          case 'messages':{
            const saved=repo.conversations.saveMessages(item.body.role,id,item.body.command,
              {session:access.authorizedSession(req).id,afterCommit:fn=>chatCommits.push(fn)});
            if(contact&&saved.replayed)return fail(409,'business_operation_conflict');
            break;
          }
          case 'call':{
            const {role,profile,turns,endMessage}=item.body;
            repo.conversations.saveCall(role,id,item.body.id,profile,turns,endMessage);
            break;
          }
          case 'life':repo.life.fromPage(id,item.body.changes,item.body.habitReport,sources);break;
          case 'moment':repo.social.saveMoment(id,item.body);break;
          case 'forum':repo.social.saveForum(id,item.body);break;
          case 'interaction':repo.social.saveRecord(id,item.body);break;
        }
      }
      access.authorize(req);
      if(req.raw.aborted||reply.raw.destroyed)return fail(409,'business_page_cancelled');
      library.attachPageMedia(staged);
      if(tool){
        if(!tool.verify())return fail(409,'tool_result_invalid');
        chatCommits.push(tool.commit);
      }
      repo.recordPage(key,digest,head.sequence+1);
      return {sequence:head.sequence+1,digest};
    });
    // Only a newly validated, committed visit can settle a bill. Receipt lookups and replays cannot.
    if(gardenCommit)confirmGarden?.(gardenCommit);
    for(const fn of chatCommits)fn();
    consume?.();
    return result;
  });
}
