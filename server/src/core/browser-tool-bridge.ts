import type {GenerationRun,Generated} from './app-tool-usage.ts';
import type {PageChange} from '../business/page-routes.ts';
import type {RoleToolReceipt} from '../business/role-tool-receipt.ts';
import {checkCalendarCommit} from './archive-write.ts';
import {isDeepStrictEqual} from 'node:util';
import {sensitive} from './sensitive-write.ts';
import {playback,prepareWrite,writeRole,writeTool,type LocalWrite} from './local-write.ts';
import type {CalendarTrialRepository} from './app-tool-executor.ts';
import {roleScope,type RoleRead} from './role-read.ts';
import {noteScope,type NotePilot} from './note-scope.ts';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {FastifyInstance} from 'fastify';
import type {ToolCall} from '../b1/tool-turns.ts';
import type {LocalAccess} from '../security.ts';
import {receiptLimits} from './agent-resources.ts';
import {estimateText} from '../context.ts';
import {abortable} from '../upstream.ts';
import {fail,parse,ServiceError} from '../contracts.ts';
import {AppToolGuard,type SyntheticToolSecurity} from './app-tool-guard.ts';
import {auditTrail} from './app-tool-audit.ts';
import {dailyKind,inlineBaseArguments} from './daily-tools.ts';
import {classify,consistentResult,forumReadSummary,type ForumRead,type PhonePilot,appToolReference,AppToolPolicy,validateAppToolResult} from './app-tool-policy.ts';

type Owner = ReturnType<LocalAccess['authorizedSession']>;
type Reference = z.infer<typeof appToolReference>;
const payload=z.strictObject({text:z.string().max(512)});
const result = z.discriminatedUnion('status',[
  z.strictObject({status:z.literal('success'),value:z.record(z.string(),z.unknown())}),
  z.strictObject({status:z.literal('failure'),code:z.enum(['tool_failed','tool_cancelled','tool_declined','tool_state_conflict'])})
]);
const receipt=z.strictObject({
  connectionId:z.uuid(),operationId:z.uuid(),turnId:z.uuid(),attemptId:z.uuid(),
  toolCallId:z.string().max(64),permissionRevision:z.number().int().nonnegative(),result
});
type Receipt = z.infer<typeof receipt>;
const operationRef=receipt.omit({result:true});
function receiptSize(value:unknown,singlePass=false){
  const text=JSON.stringify(value);
  return singlePass?Buffer.byteLength(text):estimateText(text);
}
type Booking={task:import('./agent-task.ts').AgentTask;plan:Extract<import('./agent-task.ts').TaskPilot,{kind:'calendar'}>;check:()=>void};
type Stamp = {onFailure?:(id:string,code:string)=>void;singlePass?:boolean;inlineGeneration?:boolean;mcp?:boolean;dailyZone?:string;booking?:Booking;verifyTurn?:()=>void;roleRead?:RoleRead;accounting?:GenerationRun;notes?:NotePilot;inspection?:PhonePilot;forumRead?:ForumRead;musicListOnly?:boolean;resultBudget?:(value:unknown)=>void;turnId:string;attemptId:string;utcOffsetMinutes?:number};
type OperationState = 'pending'|'dispatched'|'succeeded'|'failed'|'timed_out'|'cancelled';
const permit=operationRef.extend({confirmation:z.unknown().optional(),generated:z.unknown().optional(),reference:appToolReference,toolName:z.string().max(64),
  args:z.record(z.string(),z.unknown()),digest:z.string().length(64)});
type Operation = {saved?:RoleToolReceipt;verifyCalendar?:()=>void;confirmation?:object;sentToPage?:boolean;generated?:Generated;permitted?:boolean;digest?:string;verifying?:boolean;verifyEffect?:(result:unknown)=>Promise<void>;localDate?:string;verify?:()=>void;toolName:string;args:Record<string,unknown>;toolCallId:string;deadline:number;state:OperationState;finish:(result:Receipt['result'])=>void};
type Active = {reader?:ReturnType<typeof roleScope>;notes?:ReturnType<typeof noteScope>;audit:ReturnType<typeof auditTrail>;signal:AbortSignal;stamp:Stamp;cancel:AbortController;operations:Map<string,Operation>;seen:Set<string>};
type Connection = {
  id:string;owner:Owner;ref:Reference;expiresAt:number;conversationId:string;active?:Active;release?:()=>void;
};
const definitions=['test_echo','test_delay','test_failure','test_cancel','test_duplicate'].map(name=>({
  name,description:'Return a synthetic string in a local bridge test.',
  inputSchema:{type:'object',properties:{text:{type:'string',maxLength:512}},required:['text'],additionalProperties:false},
  validateArguments:(value:unknown)=>payload.safeParse(value).success
}));

function checkInspection(pilot:PhonePilot|undefined,role:string){
  if(pilot&&(role!==pilot.role||pilot.allows(role,pilot.app)!==true))return fail(403,'app_tool_permission_denied');
}

export class BrowserToolBridge {
  private readonly connections=new Map<string,Connection>();
  private readonly guard?:AppToolGuard;
  constructor(private readonly policy:AppToolPolicy,private readonly synthetic=false,private readonly deadlineMs=8000,
    private readonly security?:SyntheticToolSecurity,private readonly calendar?:CalendarTrialRepository,private readonly localWrite?:LocalWrite){
    if(security)this.guard=new AppToolGuard(security);
  }

  get requiresPermit(){return !!this.localWrite&&!playback(this.localAction);}
  get generation(){return this.localWrite?.generation;}
  get localAction(){return this.localWrite?.action;}
  get privateOwner(){return this.policy.privateOwner;}
  forumAuthor(id:string){return this.policy.forumAuthor(id);}
  get serverCalendar(){return Boolean(this.calendar);}

  private lookup(owner:Owner,id:string){
    const connection=this.connections.get(id);
    if(!connection||connection.owner.id!==owner.id||connection.expiresAt<=Date.now())return fail(410,'tool_connection_expired');
    return connection;
  }

  register(owner:Owner,ref:Reference){
    if(!this.policy.allowedNames(owner,ref).length){
      auditTrail(this.security?.audit)('rejected',undefined,'app_tool_permission_denied');
      return fail(403,'app_tool_permission_denied');
    }
    const id=randomUUID();
    const expiresAt=Math.min(owner.expiresAt,Date.now()+60_000);
    const connection:Connection={id,owner,ref:{...ref},expiresAt,conversationId:randomUUID()};
    // Reject new work on a departed page before replacing its live connection.
    connection.release=this.policy.trackBridge(owner,ref,connection);
    for(const [id,existing] of this.connections){
      if(existing.expiresAt<=Date.now()||(existing.owner.id===owner.id&&existing.ref.clientInstanceId===ref.clientInstanceId))this.close(id);
    }
    if(this.connections.size>=128){
      connection.release?.();
      return fail(429,'tool_connection_limit');
    }
    this.connections.set(id,connection);
    return {connectionId:id,expiresAt};
  }

  taskBinding(owner:Owner,id:string){
    const {bindingId,revision,roleRef}=this.lookup(owner,id).ref;
    return {binding:bindingId,revision,role:roleRef};
  }

  boundRole(owner:Owner,id:string){return this.lookup(owner,id).ref.roleRef;}
  allows(owner:Owner,id:string,name:string,mcp=false){
    const connection=this.connections.get(id);
    return Boolean(connection&&connection.owner.id===owner.id&&connection.expiresAt>Date.now()&&
      this.policy.allowedNames(owner,connection.ref,mcp).includes(name));
  }

  private close(id:string){
    const connection=this.connections.get(id);
    this.connections.delete(id);
    connection?.active?.cancel.abort(new ServiceError(409,'tool_cancelled'));
    connection?.release?.();
  }

  cancel(owner:Owner,id:string){
    if(this.connections.get(id)?.owner.id===owner.id)this.close(id);
  }

  private verifyGrants(active:Active){
    try{active.stamp.verifyTurn?.();}
    catch(error){
      active.cancel.abort(error);
      return fail(403,'app_tool_permission_denied');
    }
  }

  begin(owner:Owner,id:string,stamp:Stamp,signal:AbortSignal,emit:(event:string,value:unknown)=>Promise<void>){
    const connection=this.lookup(owner,id);
    if(connection.active)return fail(409,'tool_connection_in_use');
    const audit=auditTrail(this.security?.audit,stamp.accounting?.trace);
    const candidates=this.policy.definitions(owner,connection.ref,stamp.mcp).filter(t=>t.name!=='read_notes'||stamp.notes||this.policy.privateOwner);
    const daily=()=>this.policy.dailyDefinitions(connection.ref.roleRef,stamp.dailyZone);
    const choices=candidates.some(tool=>dailyKind(tool.name))?daily():[];
    const available=candidates.filter(tool=>!dailyKind(tool.name)||choices.some(choice=>choice.name===tool.name));
    if(!available.length){
      audit('rejected',undefined,'app_tool_permission_denied');
      return fail(403,'app_tool_permission_denied');
    }
    checkInspection(stamp.inspection,connection.ref.roleRef);
    const local=this.localWrite;
    if(local&&connection.ref.roleRef!==writeRole)return fail(403,'app_tool_permission_denied');
    const projected=local?this.policy.contractDefinition(owner,connection.ref,writeTool(local.action),
      ['bubble','gift','calendar','append','care'].includes(local.action)?undefined:local.action,true,Boolean(local.generation)):this.calendar?this.policy.contractDefinition(owner,connection.ref,'get_calendar_events'):
      stamp.roleRead?this.policy.contractDefinition(owner,connection.ref,stamp.roleRead.name):
      stamp.notes?this.policy.contractDefinition(owner,connection.ref,'read_notes'):
      stamp.inspection?this.policy.contractDefinition(owner,connection.ref,'inspect_phone_app',stamp.inspection.app):
      stamp.forumRead?this.policy.contractDefinition(owner,connection.ref,'use_x_forum',stamp.forumRead):
      stamp.musicListOnly?this.policy.contractDefinition(owner,connection.ref,'manage_shared_music','list'):undefined;
    const booking=stamp.booking;
    const pinned=booking?.plan.version();
    const verifyCalendar=()=>{
      if(!booking)return;
      booking.check();
      this.policy.requireAllowed(owner,connection.ref,['get_calendar_events','create_calendar_event']);
      if(!pinned||booking.plan.version()!==pinned)return fail(409,'tool_state_conflict');
    };
    const readCalendar=booking?this.policy.contractDefinition(owner,connection.ref,'get_calendar_events'):undefined;
    const enabledDefinitions=projected?(readCalendar?[readCalendar,projected]:[projected]):this.synthetic?definitions:available.map(tool=>choices.find(choice=>choice.name===tool.name)??({...tool,validateArguments:(value:unknown)=>{
      const valid=this.policy.validateArguments(tool.name,value);
      if(!valid)audit('rejected',undefined,'invalid_tool_arguments');
      return valid;
    }}));
    const allowed=(names:readonly string[])=>this.policy.requireAllowed(owner,connection.ref,this.synthetic?['get_calendar_events']:names);
    const permitted=enabledDefinitions.map(tool=>tool.name);
    let verified=false;
    const used=new Set<string>();
    allowed(permitted);
    const cancel=new AbortController();
    const combined=AbortSignal.any([signal,cancel.signal]);
    const calendar=this.calendar?.pin(connection.ref.roleRef);
    const notes=stamp.notes?noteScope(stamp.notes,connection.ref.roleRef,connection.ref.bindingId):undefined;
    const reader=stamp.roleRead?roleScope(stamp.roleRead,connection.ref.roleRef,connection.ref.bindingId):undefined;
    const active:Active={reader,notes,audit,stamp,signal:combined,cancel,operations:new Map(),seen:new Set()};
    const selections=new Map<string,{name:string;row:Record<string,unknown>}>();
    // The one-minute handshake must still be valid at begin(). Once claimed,
    // this single-use connection belongs to the live request and its session.
    // The watcher, permission revisions and individual operation deadlines remain active.
    connection.expiresAt=Math.min(connection.owner.expiresAt,owner.expiresAt);
    connection.active=active;
    const effects:(()=>boolean)[]=[];
    const checkTurn=()=>{
      combined.throwIfAborted();
      this.verifyGrants(active);
      reader?.verify();
      notes?.verify();
      calendar?.verify();
      checkInspection(stamp.inspection,connection.ref.roleRef);
      this.lookup(owner,id);
      const current=this.synthetic?permitted:this.policy.allowedNames(owner,connection.ref,stamp.mcp)
        .filter(name=>permitted.includes(name));
      if(!current.length)return fail(403,'app_tool_permission_denied');
      // Reuse only this synchronous grant check. The next poll and dispatch read live grants again.
      if(this.synthetic)allowed([current[0]]);
      else for(const name of used)if(!current.includes(name))return fail(403,'app_tool_permission_denied');
      return current;
    };
    const beforeRound=()=>{
      const current=checkTurn();
      if(effects.some(verify=>!verify()))return fail(409,'tool_result_invalid');
      return current;
    };
    const recheck=()=>{
      try{checkTurn();}
      catch(error){active.cancel.abort(error);}
    };
    const unsubscribe=this.guard?this.policy.onChange(recheck):undefined;
    const watcher=setInterval(recheck,50);
    watcher.unref();

    const dispatch=async(input:readonly ToolCall[])=>{
      const calls=structuredClone(input);
      beforeRound();
      const calendarQuery=booking&&calls[0]?.name==='get_calendar_events';
      if(booking){
        const call=calls[0],event=booking.plan.event;
        if(calls.length!==1||(calendarQuery?used.size!==0||call.arguments.startDate!==event.date||
          call.arguments.endDate!==event.date:call.name!=='create_calendar_event'||!used.has('get_calendar_events')||
          used.size!==1||!isDeepStrictEqual(call.arguments,event)))return fail(403,'app_tool_permission_denied');
        if(!calendarQuery)verifyCalendar();
      }
      if((calendar||local&&!booking)&&(calls.length!==1||used.size))return fail(409,'duplicate_or_unknown_tool_call');
      const batch=new Set<string>();
      const decisions=new Map<string,ReturnType<AppToolPolicy['authorize']>>();
      for(const call of calls){
        if(!enabledDefinitions.some(tool=>tool.name===call.name)||active.seen.has(call.callId)||batch.has(call.callId)){
          return fail(409,'duplicate_or_unknown_tool_call');
        }
        const base=stamp.inlineGeneration?inlineBaseArguments(call.name,call.arguments):call.arguments;
        if(!base)return fail(400,'invalid_tool_arguments');
        if(dailyKind(call.name)&&!daily().some(choice=>choice.name===call.name&&choice.validateArguments(base)))
          return fail(403,'app_tool_permission_denied');
        if(projected&&(!(calendarQuery?readCalendar!:projected).validateArguments(call.arguments)||reader&&!reader.allows(call.arguments)))return fail(403,'app_tool_permission_denied');
        if(this.guard){
          const decision=this.policy.authorize(owner,connection.ref,call.name,base);
          // Bind the full validated content to the confirmation, dispatch and receipt.
          if(base!==call.arguments)decision.args={...call.arguments,...decision.args};
          decisions.set(call.callId,decision);
          call.arguments=decision.args;
        }
        batch.add(call.callId);
      }
      const writes=this.synthetic?[]:calls.filter(call=>(decisions.get(call.callId)??classify(call.name,call.arguments)).risk>=3);
      if(writes.length>1)return fail(409,'tool_write_limit');
      allowed(calls.map(call=>call.name));
      for(const call of calls)used.add(call.name);
      for(const id of batch)active.seen.add(id);
      const results=await Promise.all(calls.map(async call=>{
        const operationId=randomUUID();
        const decision=decisions.get(call.callId);
        const deadline=Math.min(connection.expiresAt,Date.now()+this.deadlineMs,decision?.expiresAt??Infinity);
        let finish!:Operation['finish'];
        const outcome=new Promise<Receipt['result']>(resolve=>{finish=resolve;});
        const operation:Operation={toolName:call.name,args:call.arguments,toolCallId:call.callId,deadline,state:'pending',finish};
        active.operations.set(operationId,operation);
        const expiry=new AbortController();
        const timer=setTimeout(()=>expiry.abort(new ServiceError(504,'tool_timed_out')),Math.max(0,deadline-Date.now()));
        const waitSignal=AbortSignal.any([combined,expiry.signal]);
        let ticket:Awaited<ReturnType<AppToolGuard['reserve']>>|undefined;
        let proof:Awaited<ReturnType<typeof prepareWrite>>|undefined;
        audit('requested',call);
        try{
          const kind=local?.action==='care'&&call.arguments.generateNote&&!call.arguments.message?'garden':local?.action==='refresh'?'forum':call.arguments.imageDescription!==undefined?'optional_image':undefined;
          if(local&&!calendarQuery){
            if(!this.guard||!decision||decision.risk!==(sensitive(local.action)?4:3))return fail(403,'tool_confirmation_required');
            proof=await abortable(prepareWrite(booking?{...local,requireEmpty:true}:local,connection.ref.roleRef,connection.ref.bindingId,stamp.turnId,
              decision.args,waitSignal),waitSignal);
            if(booking){
              verifyCalendar();
              operation.verifyCalendar=verifyCalendar;
              booking.task.confirming();
            }
            operation.digest=proof.digest;
            if('confirmation' in proof)operation.confirmation=proof.confirmation;
            const expected=proof;
            operation.verifyEffect=value=>abortable(expected.verifyEffect(value),waitSignal);
            beforeRound();
          }
          if(this.guard&&decision&&decision.risk>=3){
            const {name,risk,args}=decision;
            const {roleRef:role,bindingId,revision}=connection.ref;
            ticket=await this.guard.reserve({name,risk,args,role,bindingId,revision,connectionId:id,
              ...(operation.confirmation&&{confirmation:operation.confirmation}),...(proof&&{targetDigest:proof.digest}),...(kind&&local?.generation&&{generation:kind}),...(local?.action==='gift'&&{recipient:'user' as const}),
              turnId:stamp.turnId,attemptId:stamp.attemptId,deadline},waitSignal,owner.expiresAt);
            if(proof)await abortable(proof.verify(),waitSignal);
            operation.verify=ticket.verify;
            audit('confirmed',call);
          }
          const send=Promise.resolve().then(async()=>{
            waitSignal.throwIfAborted();
            beforeRound();
            allowed([call.name]);
            ticket?.dispatch();
            if(this.guard&&call.name==='get_upcoming_events'&&stamp.utcOffsetMinutes!==undefined){
              operation.localDate=new Date(Date.now()+stamp.utcOffsetMinutes*60000).toISOString().slice(0,10);
            }
            operation.state='dispatched';
            audit('dispatched',call);
            stamp.accounting?.dispatched(connection.ref.revision);
            if(operation.verifyCalendar)operation.verifyCalendar();
            if(kind&&local){
              if(!stamp.accounting||!proof||!('attach' in proof)||!proof.settings||!ticket)return fail(403,'tool_confirmation_required');
              waitSignal.throwIfAborted();
              ticket.verify();
              beforeRound();
              const {countries,language}=proof.settings;
              operation.generated=await abortable(stamp.accounting.generate(operation.args,waitSignal,countries,language,'garden' in proof.settings?proof.settings.garden:undefined),waitSignal);
              await abortable(proof.verify(),waitSignal);
              ticket.verify();
              beforeRound();
              proof.attach(operation.generated);
            }
            if(calendar||(proof&&'move' in proof)){
              // This operation never leaves the server. No browser receipt may settle it.
              waitSignal.throwIfAborted();
              beforeRound();
              if(Date.now()>=deadline)return fail(504,'tool_timed_out');
              const value=calendar?calendar.execute(operation.args):proof&&'move' in proof?proof.move():fail(409,'tool_result_invalid');
              waitSignal.throwIfAborted();
              if(Date.now()>=deadline)return fail(504,'tool_timed_out');
              beforeRound();
              stamp.resultBudget?.(value);
              audit('accepted',call);
              operation.finish({status:'success',value});
              return;
            }
            const ref=call.arguments.ref;
            const selected=typeof ref==='string'?selections.get(ref):undefined;
            if(selected)selections.delete(String(ref));
            operation.saved=this.policy.receipt(connection.ref.roleRef,stamp.turnId,call.name,call.arguments,selected,operationId,stamp.dailyZone);
            operation.sentToPage=true;
            return emit('tool_request',{
              ...(operation.saved?.stage&&{pageReceipt:true}),
              ...(stamp.inlineGeneration&&{inlineGeneration:true}),
              ...(local?.generation&&{generation:true}),
              connectionId:id,conversationId:connection.conversationId,turnId:stamp.turnId,attemptId:stamp.attemptId,
              toolCallId:call.callId,operationId,permissionRevision:connection.ref.revision,toolName:call.name,
              ...(operation.generated&&{generated:operation.generated}),...(operation.confirmation&&{confirmation:operation.confirmation}),...(proof&&{writeDigest:proof.digest}),...(reader&&'pin' in reader&&{positionPin:reader.pin}),...(notes&&{noteScope:notes.versions}),arguments:call.arguments,deadline,remainingMs:Math.max(0,deadline-Date.now())
            });
          });
          const [,value]=await abortable(Promise.all([send,outcome]),waitSignal);
          beforeRound();
          if(value.status==='failure'){
            stamp.onFailure?.(call.callId,value.code);
            return fail(409,value.code==='tool_cancelled'?value.code:'tool_failed');
          }
          if(this.policy.privateOwner&&Array.isArray(value.value.rows)){
            for(const row of value.value.rows)if(typeof row.ref==='string')selections.set(row.ref,{name:call.name,row});
          }
          const saved=operation.saved;
          if(saved&&value.value.status!=='unavailable')effects.push(()=>saved(value.value));
          if(proof)verified=true;
          operation.state='succeeded';
          audit('completed',call);
          stamp.accounting?.verified(operation.generated);
          return {callId:call.callId,value:value.value};
        }catch(error){
          const reason=expiry.signal.aborted?'tool_timed_out':error instanceof ServiceError?error.code:'tool_failed';
          audit(ticket&&operation.state==='dispatched'?'unknown':combined.aborted?'cancelled':'rejected',call,reason);
          operation.state=expiry.signal.aborted?'timed_out':combined.aborted?'cancelled':'failed';
          active.cancel.abort(error);
          throw error;
        }finally{
          ticket?.settle(operation.state==='succeeded');
          clearTimeout(timer);
          active.operations.delete(operationId);
        }
      }));
      if(!this.synthetic){
        const size=results.reduce((sum,item)=>sum+receiptSize(item.value,stamp.singlePass),0);
        if(size>(stamp.singlePass?receiptLimits.totalBytes:2000))return fail(413,'tool_results_too_large');
      }
      return results;
    };

    const resolve=async(calls:readonly ToolCall[])=>{
      try{
        const results=await dispatch(calls);
        if(!this.synthetic&&calls.length)this.policy.recentTool(owner,connection.ref,calls.at(-1)!.name);
        return results;
      }
      catch(error){
        audit('rejected',undefined,error instanceof ServiceError?error.code:'tool_failed');
        throw error;
      }
    };
    const recover=async()=>{
      if(!booking||!local||booking.plan.recoverTurn!==stamp.turnId)return fail(403,'app_tool_permission_denied');
      beforeRound();
      const found=await abortable(checkCalendarCommit(local,stamp.turnId,connection.ref.bindingId,booking.plan.event,combined),combined);
      beforeRound();
      return found;
    };
    return {lastTool:this.policy.recentTool(owner,connection.ref),signal:combined,beforeRound,recover,verified:()=>verified,definitions:enabledDefinitions,resolve,
      close:()=>{unsubscribe?.();clearInterval(watcher);this.close(id);}};
  }

  authorizeSocialRead(owner:Owner,ref:Reference,tool:string,connectionId?:string,operationId?:string){
    this.policy.requireAllowed(owner,ref,[tool]);
    if(this.guard)this.socialOperation(owner,connectionId??'',operationId??'',ref,tool);
  }

  private socialOperation(owner:Owner,connectionId:string,operationId:string,ref:Reference,name:string){
    const connection=this.lookup(owner,connectionId);
    const active=connection.active;
    const operation=active?.operations.get(operationId);
    if(!active||active.signal.aborted||!operation||operation.state!=='dispatched'||operation.deadline<=Date.now()||
      operation.toolName!==name||connection.ref.bindingId!==ref.bindingId||connection.ref.roleRef!==ref.roleRef||
      connection.ref.clientInstanceId!==ref.clientInstanceId||connection.ref.revision!==ref.revision)
      return fail(403,'app_tool_permission_denied');
    this.policy.requireAllowed(owner,connection.ref,[name]);
    operation.verify?.();
    this.verifyGrants(active);
    return {active,operation};
  }

  stagePage(owner:Owner,id:string,changes:PageChange[]){
    for(const connection of this.connections.values()){
      if(connection.owner.id!==owner.id)continue;
      const pending=connection.active?.operations.get(id);
      if(!pending?.sentToPage||!pending.saved?.stage)continue;
      this.socialOperation(owner,connection.id,id,connection.ref,pending.toolName);
      return pending.saved.stage(changes);
    }
    return fail(403,'app_tool_permission_denied');
  }

  // Require the actual in-flight dispatch, not merely the role's general permission.
  allowSignedNote(owner:Owner,turnId:string,note:Record<string,unknown>){
    if(!this.policy.privateOwner||typeof note.sourceOperation!=='string')return false;
    for(const [id,connection] of this.connections){
      if(connection.owner.id!==owner.id||!connection.active?.operations.has(note.sourceOperation))continue;
      const append=note.source==='append';
      const {active,operation}=this.socialOperation(owner,id,note.sourceOperation,connection.ref,
        append?'append_shared_note':'create_signed_note');
      const {title,text}=operation.args;
      if(operation.sentToPage!==true||connection.ref.roleRef!==note.authorRole||active.stamp.turnId!==turnId||typeof text!=='string')return false;
      if(append)return text===note.body;
      return typeof title==='string'&&note.title===title.trim()&&note.body===text.trim()&&
        Number.isSafeInteger(note.createdAt)&&note.createdAt===note.updatedAt;
    }
    return false;
  }

  forumCommand(owner:Owner,connectionId:string,operationId:string,ref:Reference){
    const {active,operation}=this.socialOperation(owner,connectionId,operationId,ref,'use_x_forum');
    if(this.guard&&!operation.verify)return fail(403,'app_tool_permission_denied');
    return {role:ref.roleRef,turnId:active.stamp.turnId,args:operation.args};
  }

  permit(owner:Owner,body:z.infer<typeof permit>){
    if(!this.requiresPermit)return fail(403,'app_tool_permission_denied');
    const {active,operation}=this.socialOperation(owner,body.connectionId,body.operationId,body.reference,body.toolName);
    if(!operation.sentToPage||!isDeepStrictEqual(operation.confirmation,body.confirmation)||!isDeepStrictEqual(operation.generated,body.generated)||operation.permitted||!operation.verify||operation.digest!==body.digest||body.turnId!==active.stamp.turnId||
      body.attemptId!==active.stamp.attemptId||body.permissionRevision!==body.reference.revision||
      body.toolCallId!==operation.toolCallId||!isDeepStrictEqual(operation.args,body.args))return fail(409,'tool_confirmation_stale');
    operation.verifyCalendar?.();
    active.stamp.booking?.task.permit();
    operation.permitted=true;
    return {ok:true};
  }

  accept(owner:Owner,body:Receipt){
    const connection=this.connections.get(body.connectionId);
    const audit=connection?.owner.id===owner.id?connection.active?.audit:undefined;
    const rejected=(error:unknown):never=>{
      (audit??auditTrail(this.security?.audit))('rejected',undefined,error instanceof ServiceError?error.code:'tool_failed');
      throw error;
    };
    try{return this.consume(owner,body)?.catch(rejected);}
    catch(error){return rejected(error);}
  }

  private current(owner:Owner,body:Omit<Receipt,'result'>){
    if(this.calendar||playback(this.localAction))return fail(409,'tool_result_invalid');
    const connection=this.lookup(owner,body.connectionId);
    const active=connection.active;
    if(!active||active.signal.aborted||active.stamp.turnId!==body.turnId||active.stamp.attemptId!==body.attemptId||
       connection.ref.revision!==body.permissionRevision)return fail(409,'tool_result_invalid');
    const operation=active.operations.get(body.operationId);
    if(!operation||operation.state!=='dispatched'||operation.deadline<=Date.now()||operation.toolCallId!==body.toolCallId)return fail(409,'tool_result_invalid');
    this.policy.requireAllowed(owner,connection.ref,[this.synthetic?'get_calendar_events':operation.toolName]);
    this.verifyGrants(active);
    active.reader?.verify();
    active.notes?.verify();
    checkInspection(active.stamp.inspection,connection.ref.roleRef);
    return {active,connection,operation};
  }

  // Recheck a buffered browser event without consuming it, granting a write,
  // extending its lifetime, or disclosing any tool arguments.
  check(owner:Owner,body:Omit<Receipt,'result'>){
    const {operation}=this.current(owner,body);
    if(!operation.sentToPage||operation.permitted||operation.verifying)return fail(409,'tool_result_invalid');
    operation.verify?.();
    return {remainingMs:Math.max(0,operation.deadline-Date.now())};
  }

  private consume(owner:Owner,body:Receipt,verified?:Operation):Promise<void>|undefined{
    const {active,connection,operation}=this.current(owner,body);
    if(!this.synthetic&&body.result.status==='success'&&
       receiptSize(body.result.value,active.stamp.singlePass)>(active.stamp.singlePass?receiptLimits.resultBytes:800))
      return fail(413,'tool_result_too_large');
    let result=active.stamp.forumRead&&body.result.status==='success'?
      {...body.result,value:forumReadSummary(active.stamp.forumRead,connection.ref.roleRef,operation.args,body.result.value)}:body.result;
    if(active.stamp.inspection&&result.status==='success'&&result.value.status==='ok'){
      const {app,...summary}=result.value;
      if(app!==active.stamp.inspection.app||app!==operation.args.app)return fail(400,'invalid_tool_result_schema');
      result={...result,value:summary};
    }
    if(result.status==='success'&&(this.synthetic?!payload.safeParse(result.value).success:
      !(this.guard?consistentResult:validateAppToolResult)(operation.toolName,operation.args,result.value,operation.localDate)))return fail(400,'invalid_tool_result_schema');
    if(operation.saved&&result.status==='success'&&!operation.saved(result.value))return fail(409,'tool_result_invalid');
    if(dailyKind(operation.toolName)&&result.status==='success'&&result.value.status==='saved'&&
      !this.policy.dailySaved(connection.ref.roleRef,operation.toolName,String(operation.args.day)))
      return fail(409,'tool_result_invalid');
    if(result.status==='success'&&(active.reader&&!active.reader.matches(operation.args,result.value)||
      active.notes&&!active.notes.matches(operation.args,result.value)))
      return fail(400,'invalid_tool_result_schema');
    const query=active.stamp.booking&&operation.toolName==='get_calendar_events';
    if(this.requiresPermit&&!query&&result.status==='success'){
      if(!operation.permitted)return fail(409,'tool_result_invalid');
      operation.verify?.();
    }
    if(this.localWrite&&!query&&verified!==operation){
      if(operation.verifying||!operation.verifyEffect)return fail(409,'tool_result_invalid');
      if(result.status==='success'){
        operation.verifying=true;
        return operation.verifyEffect(result.value).then(()=>this.consume(owner,body,operation))
          .finally(()=>{operation.verifying=false;});
      }
    }
    // A verified business commit survives a failed summary or a late cancellation.
    if(active.stamp.booking&&!query&&verified===operation&&result.status==='success')active.stamp.booking.task.receipt(true);
    if(result.status==='success'&&operation.generated&&'image' in operation.generated){
      result={...result,value:{...result.value,illustration:operation.generated.image?'attached':'failed_text_only'}};
    }
    if(body.result.status==='success')active.stamp.resultBudget?.(operation.generated&&result.status==='success'?result.value:body.result.value);
    active.audit('accepted',{name:operation.toolName,arguments:operation.args});
    active.operations.delete(body.operationId);
    operation.finish(result);
    return undefined;
  }

  shutdown(){
    for(const id of this.connections.keys())this.close(id);
  }
}

export function registerBrowserToolBridge(app:FastifyInstance,access:LocalAccess,bridge:BrowserToolBridge){
  const prefix='/api/v1/b2/app-tools/bridge';
  app.addHook('preClose',async()=>bridge.shutdown());
  app.post(prefix+'/connections',{bodyLimit:4096},req=>
    bridge.register(access.authorizedSession(req),parse(appToolReference,req.body)));
  app.post(prefix+'/check',{bodyLimit:1024},req=>
    bridge.check(access.authorizedSession(req),parse(operationRef,req.body)));
  if(bridge.requiresPermit)app.post(prefix+'/permit',{bodyLimit:8192},req=>
    bridge.permit(access.authorizedSession(req),parse(permit,req.body)));
  app.post(prefix+'/results',{bodyLimit:receiptLimits.resultBytes+1024},async req=>{
    await bridge.accept(access.authorizedSession(req),parse(receipt,req.body));
    return {ok:true};
  });
  app.post(prefix+'/cancel',{bodyLimit:4096},req=>{
    bridge.cancel(access.authorizedSession(req),parse(z.strictObject({connectionId:z.uuid()}),req.body).connectionId);
    return {ok:true};
  });
}
