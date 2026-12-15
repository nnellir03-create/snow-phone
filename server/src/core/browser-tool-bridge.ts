import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {FastifyInstance} from 'fastify';
import type {ToolCall} from '../b1/tool-turns.ts';
import type {LocalAccess} from '../security.ts';
import {estimateText} from '../context.ts';
import {abortable} from '../upstream.ts';
import {fail,parse,ServiceError} from '../contracts.ts';
import {appToolReference,AppToolPolicy,validateAppToolResult} from './app-tool-policy.ts';

type Owner = ReturnType<LocalAccess['authorizedSession']>;
type Reference = z.infer<typeof appToolReference>;
const payload=z.strictObject({text:z.string().max(512)});
const result = z.discriminatedUnion('status',[
  z.strictObject({status:z.literal('success'),value:z.record(z.string(),z.unknown())}),
  z.strictObject({status:z.literal('failure'),code:z.enum(['tool_failed','tool_cancelled'])})
]);
const receipt=z.strictObject({
  connectionId:z.uuid(),operationId:z.uuid(),turnId:z.uuid(),attemptId:z.uuid(),
  toolCallId:z.string().max(64),permissionRevision:z.number().int().nonnegative(),result
});
type Receipt = z.infer<typeof receipt>;
type Stamp = {turnId:string;attemptId:string};
type OperationState = 'pending'|'dispatched'|'succeeded'|'failed'|'timed_out'|'cancelled';
type Operation = {toolName:string;args:Record<string,unknown>;toolCallId:string;deadline:number;state:OperationState;finish:(result:Receipt['result'])=>void};
type Active = {signal:AbortSignal;stamp:Stamp;cancel:AbortController;operations:Map<string,Operation>;seen:Set<string>};
type Connection = {
  id:string;owner:Owner;ref:Reference;expiresAt:number;conversationId:string;active?:Active;
};
const definitions=['test_echo','test_delay','test_failure','test_cancel','test_duplicate'].map(name=>({
  name,description:'Return a synthetic string in a local bridge test.',
  inputSchema:{type:'object',properties:{text:{type:'string',maxLength:512}},required:['text'],additionalProperties:false},
  validateArguments:(value:unknown)=>payload.safeParse(value).success
}));

export class BrowserToolBridge {
  private readonly connections=new Map<string,Connection>();
  constructor(private readonly policy:AppToolPolicy,private readonly synthetic=false,private readonly deadlineMs=8000){}

  private lookup(owner:Owner,id:string){
    const connection=this.connections.get(id);
    if(!connection||connection.owner.id!==owner.id||connection.expiresAt<=Date.now())return fail(410,'tool_connection_expired');
    return connection;
  }

  register(owner:Owner,ref:Reference){
    if(!this.policy.definitions(owner,ref).length)return fail(403,'app_tool_permission_denied');
    for(const [id,existing] of this.connections){
      if(existing.expiresAt<=Date.now()||(existing.owner.id===owner.id&&existing.ref.clientInstanceId===ref.clientInstanceId))this.close(id);
    }
    if(this.connections.size>=128)return fail(429,'tool_connection_limit');
    const id=randomUUID();
    const expiresAt=Math.min(owner.expiresAt,Date.now()+60_000);
    this.connections.set(id,{id,owner,ref:{...ref},expiresAt,conversationId:randomUUID()});
    return {connectionId:id,expiresAt};
  }

  boundRole(owner:Owner,id:string){return this.lookup(owner,id).ref.roleRef;}
  allows(owner:Owner,id:string,name:string){
    const connection=this.connections.get(id);
    return Boolean(connection&&connection.owner.id===owner.id&&connection.expiresAt>Date.now()&&
      this.policy.definitions(owner,connection.ref).some(tool=>tool.name===name));
  }

  private close(id:string){
    const connection=this.connections.get(id);
    this.connections.delete(id);
    connection?.active?.cancel.abort(new ServiceError(409,'tool_cancelled'));
  }

  cancel(owner:Owner,id:string){
    if(this.connections.get(id)?.owner.id===owner.id)this.close(id);
  }

  begin(owner:Owner,id:string,stamp:Stamp,signal:AbortSignal,emit:(event:string,value:unknown)=>Promise<void>){
    const connection=this.lookup(owner,id);
    if(connection.active)return fail(409,'tool_connection_in_use');
    const available=this.policy.definitions(owner,connection.ref);
    if(!available.length)return fail(403,'app_tool_permission_denied');
    const enabledDefinitions=this.synthetic?definitions:available.map(tool=>({...tool,validateArguments:(value:unknown)=>this.policy.validateArguments(tool.name,value)}));
    const allowed=(names:readonly string[])=>this.policy.requireAllowed(owner,connection.ref,this.synthetic?['get_calendar_events']:names);
    const permitted=enabledDefinitions.map(tool=>tool.name);
    const used=new Set<string>();
    allowed(permitted);
    const cancel=new AbortController();
    const combined=AbortSignal.any([signal,cancel.signal]);
    const active:Active={stamp,signal:combined,cancel,operations:new Map(),seen:new Set()};
    connection.active=active;
    const beforeRound=()=>{
      combined.throwIfAborted();
      this.lookup(owner,id);
      const current=this.synthetic?permitted:this.policy.definitions(owner,connection.ref)
        .map(tool=>tool.name).filter(name=>permitted.includes(name));
      if(!current.length)return fail(403,'app_tool_permission_denied');
      allowed(used.size?[...used]:[current[0]]);
      return current;
    };
    const watcher=setInterval(()=>{
      try{beforeRound();}
      catch(error){active.cancel.abort(error);}
    },50);
    watcher.unref();

    const resolve=async(calls:readonly ToolCall[])=>{
      beforeRound();
      const batch=new Set<string>();
      for(const call of calls){
        if(!enabledDefinitions.some(tool=>tool.name===call.name)||active.seen.has(call.callId)||batch.has(call.callId)){
          return fail(409,'duplicate_or_unknown_tool_call');
        }
        batch.add(call.callId);
      }
      const writes=calls.filter(call=>call.name==='give_user_simulated_money'||
        call.name==='manage_shared_music'&&call.arguments.action!=='list'||call.name==='leave_reading_bubble'||
        call.name==='use_x_forum'&&!['browse','thread','view_profile','inbox'].includes(String(call.arguments.action)));
      if(writes.length>1)return fail(409,'tool_write_limit');
      allowed(calls.map(call=>call.name));
      for(const call of calls)used.add(call.name);
      for(const id of batch)active.seen.add(id);
      const results=await Promise.all(calls.map(async call=>{
        const operationId=randomUUID();
        const deadline=Math.min(connection.expiresAt,Date.now()+this.deadlineMs);
        let finish!:Operation['finish'];
        let rejectResult!:(reason:Error)=>void;
        const outcome=new Promise<Receipt['result']>((resolve,reject)=>{finish=resolve;rejectResult=reject;});
        const operation:Operation={toolName:call.name,args:call.arguments,toolCallId:call.callId,deadline,state:'pending',finish};
        active.operations.set(operationId,operation);
        const expiry=new AbortController();
        const timer=setTimeout(()=>expiry.abort(new ServiceError(504,'tool_timed_out')),Math.max(0,deadline-Date.now()));
        const waitSignal=AbortSignal.any([combined,expiry.signal]);
        try{
          operation.state='dispatched';
          const [,value]=await abortable(Promise.all([Promise.resolve().then(()=>emit('tool_request',{
            connectionId:id,conversationId:connection.conversationId,...stamp,toolCallId:call.callId,
            operationId,permissionRevision:connection.ref.revision,toolName:call.name,arguments:call.arguments,
            deadline,remainingMs:Math.max(0,deadline-Date.now())
          })),outcome]),waitSignal);
          beforeRound();
          if(value.status==='failure')return fail(409,value.code);
          operation.state='succeeded';
          return {callId:call.callId,value:value.value};
        }catch(error){
          operation.state=expiry.signal.aborted?'timed_out':combined.aborted?'cancelled':'failed';
          active.cancel.abort(error);
          throw error;
        }finally{
          clearTimeout(timer);
          rejectResult(new ServiceError(409,'tool_cancelled'));
          active.operations.delete(operationId);
        }
      }));
      if(!this.synthetic&&results.reduce((sum,item)=>sum+estimateText(JSON.stringify(item.value)),0)>2000)return fail(413,'tool_results_too_large');
      return results;
    };

    return {signal:combined,beforeRound,definitions:enabledDefinitions,resolve,
      close:()=>{clearInterval(watcher);this.close(id);}};
  }

  forumCommand(owner:Owner,connectionId:string,operationId:string,ref:Reference){
    const connection=this.lookup(owner,connectionId);
    const active=connection.active;
    const operation=active?.operations.get(operationId);
    if(!active||active.signal.aborted||!operation||operation.state!=='dispatched'||operation.deadline<=Date.now()||
      operation.toolName!=='use_x_forum'||connection.ref.bindingId!==ref.bindingId||
      connection.ref.roleRef!==ref.roleRef||connection.ref.clientInstanceId!==ref.clientInstanceId||
      connection.ref.revision!==ref.revision)return fail(403,'app_tool_permission_denied');
    this.policy.requireAllowed(owner,connection.ref,['use_x_forum']);
    return {role:ref.roleRef,turnId:active.stamp.turnId,args:operation.args};
  }

  accept(owner:Owner,body:Receipt){
    const connection=this.lookup(owner,body.connectionId);
    const active=connection.active;
    if(!active||active.signal.aborted||active.stamp.turnId!==body.turnId||active.stamp.attemptId!==body.attemptId||
       connection.ref.revision!==body.permissionRevision)return fail(409,'tool_result_invalid');
    const operation=active.operations.get(body.operationId);
    if(!operation||operation.state!=='dispatched'||operation.deadline<=Date.now()||operation.toolCallId!==body.toolCallId)return fail(409,'tool_result_invalid');
    this.policy.requireAllowed(owner,connection.ref,[this.synthetic?'get_calendar_events':operation.toolName]);
    if(!this.synthetic&&body.result.status==='success'&&estimateText(JSON.stringify(body.result.value))>800)return fail(413,'tool_result_too_large');
    if(body.result.status==='success'&&(this.synthetic?!payload.safeParse(body.result.value).success:
      !validateAppToolResult(operation.toolName,operation.args,body.result.value)))return fail(400,'invalid_tool_result_schema');
    active.operations.delete(body.operationId);
    operation.finish(body.result);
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
  app.post(prefix+'/results',{bodyLimit:4096},req=>{
    bridge.accept(access.authorizedSession(req),parse(receipt,req.body));
    return {ok:true};
  });
  app.post(prefix+'/cancel',{bodyLimit:4096},req=>{
    bridge.cancel(access.authorizedSession(req),parse(z.strictObject({connectionId:z.uuid()}),req.body).connectionId);
    return {ok:true};
  });
}
