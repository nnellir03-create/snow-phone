export * from '../tools/private-workflow.ts';
import {createHash} from 'node:crypto';
import {DirectFailure} from '../b1/client.ts';
import type {ToolCall} from '../b1/tool-turns.ts';
import {forumEffect,turnLocks,type chatTasks,type PageAction} from './role-state.ts';
import {canPrepare,readKey} from './workflow-reads.ts';
import {forumReads} from './app-tool-policy.ts';
import {verifiedReply} from './app-replies.ts';

type Data=Record<string,unknown>;
type Action=Pick<ToolCall,'name'|'arguments'>;

// A restart must not turn a dependent write into an independent one. Keep
// only the ordered locks and argument digests, never tool input or user text.
// A later authorized decision must still select the exact remaining action.
export function workflowProgress(work:ReturnType<typeof chatTasks>,singlePass=false){
  const {ledger,sent,stamp}=work;
  const markers=[...sent];
  const saved=markers.find(id=>id.startsWith('steps:'));
  // A standalone decision has no next write. Its dispatch may have succeeded
  // even when the page disappeared before returning a receipt.
  const effects=markers.filter(id=>!id.includes(':')||id.startsWith('forum:'));
  const standalone=!saved&&singlePass&&effects.length>0;
  const terminal=(effect:string)=>'verified:single:'+createHash('sha256').update(effect).digest('hex')+':';
  const forumDispatches=new Set<string>();
  const [plan,initial]=saved?.slice(6).split(':')??[];
  let order=plan?.split(',');
  let verified=0;
  while(order&&verified<order.length&&!order[verified].startsWith('music/')&&
    markers.some(id=>id.startsWith('step:'+(verified+1)+':')))verified++;
  if(standalone)verified=effects.filter(effect=>markers.some(id=>id.startsWith(terminal(effect)))).length;
  const complete=!!(standalone&&verified===effects.length||order&&verified===order.length);
  const rejection=(effect:string)=>'rejected:'+createHash('sha256').update(effect).digest('hex')+':';
  const pending=new Map<string,string>();
  const unresolved=standalone?effects.filter(effect=>!markers.some(id=>id.startsWith(terminal(effect)))):
    order?.[verified]&&sent.has(order[verified].split('/')[0])?[order[verified]]:[];
  const stopped=unresolved.map(effect=>markers.find(id=>id.startsWith(rejection(effect)))?.split(':').at(-1));
  const uncertain=stopped.some(reason=>reason!=='declined'&&reason!=='state_changed');
  const reason=uncertain?undefined:stopped[0];
  const lock=({name,arguments:args}:Action)=>turnLocks(name,args.action)[0];
  const key=(call:Action)=>lock(call)+'/'+createHash('sha256').update(readKey(call)).digest('hex');
  const conflict=():never=>{throw new DirectFailure('tool_state_conflict',409);};
  function check(call:Action){
    if(!saved&&!standalone||canPrepare(call)||call.name==='finish_private_reply'||call.name==='search_shared_music'||
      standalone&&sent.has('external')&&call.name.startsWith('sp_ext_')||
      call.name==='use_x_forum'&&forumReads.some(action=>action===call.arguments.action))return;
    if(!saved)conflict();
    const proof=stamp();
    if(!proof||order?.[verified]!==key(call)||sent.has(lock(call))||
      !(verified?sent.has('step:'+verified+':'+proof):initial===proof))conflict();
  }
  return {
    ...work,check,
    recovery:saved||standalone?{verified,complete,uncertain,...reason&&{reason}}:undefined,
    beginWrites(calls:readonly Action[]){
      if(standalone)conflict();
      const steps=calls.map(key);
      if(order){
        if(steps.some((step,i)=>order![verified+i]!==step))conflict();
      }else{
        if(!ledger.claim('steps:'+steps.join(',')+':'+(stamp()??'')))conflict();
        order=steps;
      }
    },
    dispatch(action:PageAction&{toolCallId?:string}){
      check({name:action.toolName,arguments:action.arguments});
      work.dispatch(action);
      const call={name:action.toolName,arguments:action.arguments};
      const effect=call.name==='use_x_forum'?forumEffect(call.arguments):lock(call)??call.name;
      if(action.toolCallId&&sent.has(effect)&&(!order||order[verified]===key(call)))
        pending.set(action.toolCallId,rejection(order?.[verified]??effect)+key(call).split('/')[1]+':');
      if(action.toolName==='use_x_forum'&&sent.has(forumEffect(action.arguments)))
        forumDispatches.add(key({name:action.toolName,arguments:action.arguments}));
    },
    failure(id:string,code:string){
      const prefix=pending.get(id);
      pending.delete(id);
      if(!prefix||code!=='tool_declined'&&code!=='tool_state_conflict')return;
      ledger.claim(prefix+(code==='tool_declined'?'declined':'state_changed'));
    },
    receipt(call:Action,value:Data){
      work.receipt(call.name,value);
      // A pending attachment or temporary player state is not a durable receipt.
      const forum=call.name==='use_x_forum';
      const effect=forum?forumEffect(call.arguments):lock(call)??call.name;
      if(forum&&!forumDispatches.has(key(call)))return;
      if(order?order[verified]!==key(call):!singlePass||!sent.has(effect))return;
      if(lock(call)==='music'||value.status!=='ok'&&value.status!=='saved'||
         !verifiedReply(call.name,call.arguments,value))return;
      // A terminal acknowledgement does not authorize another step. When
      // there is no dated context, retain the bound operation digest instead.
      const proof=stamp()??(!order||verified===order.length-1?
        createHash('sha256').update(readKey(call)).digest('hex'):undefined);
      if(!proof)return;
      const marker=order?'step:'+(verified+1)+':'+proof:terminal(effect)+proof;
      if(ledger.claim(marker)){
        sent.add(marker);
        verified++;
      }
    }
  };
}
