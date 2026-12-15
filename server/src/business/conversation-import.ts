import {createHash} from 'node:crypto';
import type {ImportRow,Profile} from './profile-repository.ts';

export const record=(value:unknown):value is Profile=>value!==null&&typeof value==='object'&&!Array.isArray(value);
export const validId=(id:unknown):id is string=>typeof id==='string'&&id.length<=512&&id.trim().length>0&&!/[\u0000-\u001f]/.test(id);
export const field=(value:unknown)=>typeof value==='string'?value:null;
export type SourceRow={id:string;ordinal:number;legacyId:string|null;payload:Profile};
export type MessageImport=SourceRow&{role:string};
export type CallImport=MessageImport&{turns:SourceRow[];endMessageId:string|null};
export type ConversationIssue={kind:'message'|'call'|'call_turn'|'call_link';ordinal:number;code:string;payload:unknown};
export type ConversationImport={messages:MessageImport[];calls:CallImport[];issues:ConversationIssue[];summary:object};

export function sequence(values:unknown[],digest:string,scope:string){
  const occupied=new Set(values.flatMap(value=>record(value)&&validId(value.id)?[value.id]:[]));
  const used=new Set<string>();
  return (payload:Profile,ordinal:number):SourceRow=>{
    let id=validId(payload.id)?payload.id:null;
    if(id===null||used.has(id)){
      let suffix=0;
      do{
        const key=JSON.stringify([digest,scope,ordinal,suffix++]);
        id='legacy-'+createHash('sha256').update(key).digest('hex').slice(0,32);
      }while(occupied.has(id)||used.has(id));
    }
    used.add(id);
    return {id,ordinal,payload,legacyId:Object.hasOwn(payload,'id')?JSON.stringify(payload.id):null};
  };
}

export function planConversationImport(data:Profile,digest:string,profiles:ImportRow[]):ConversationImport{
  const roles=new Map<string,string|null>();
  for(const {row,legacyId} of profiles){
    if(row.kind!=='char'||legacyId===null)continue;
    const original:unknown=JSON.parse(legacyId);
    if(validId(original))roles.set(original,roles.has(original)?null:row.id);
  }
  const issues:ConversationIssue[]=[];
  const messages:MessageImport[]=[];
  const calls:CallImport[]=[];
  const messageValues=Array.isArray(data.messages)?data.messages:[];
  const callValues=Array.isArray(data.callHistory)?data.callHistory:[];
  if(Object.hasOwn(data,'callHistory')&&!Array.isArray(data.callHistory))
    issues.push({kind:'call',ordinal:-1,code:'invalid_collection',payload:data.callHistory});
  const messageId=sequence(messageValues,digest,'message');
  const callId=sequence(callValues,digest,'call');
  const endMessages=new Map<string,string|null>();
  messageValues.forEach((item,ordinal)=>{
    const role=record(item)&&validId(item.role)?roles.get(item.role):undefined;
    if(!record(item)||!role){
      issues.push({kind:'message',ordinal,code:record(item)?'unresolved_role':'invalid_record',payload:item});
      return;
    }
    const row={...messageId(item,ordinal),role};
    messages.push(row);
    if(item.kind==='voiceCall'&&validId(item.id)){
      const key=JSON.stringify([role,item.id]);
      endMessages.set(key,endMessages.has(key)?null:row.id);
    }
  });
  const callCounts=new Map<string,number>();
  for(const item of callValues){
    if(!record(item)||!validId(item.role)||!validId(item.id))continue;
    const role=roles.get(item.role);
    if(!role)continue;
    const key=JSON.stringify([role,item.id]);
    callCounts.set(key,(callCounts.get(key)??0)+1);
  }
  let ambiguousCallLinks=0;
  let turnCount=0;
  let turnIssueOrdinal=0;
  callValues.forEach((item,ordinal)=>{
    const role=record(item)&&validId(item.role)?roles.get(item.role):undefined;
    if(!record(item)||!role){
      issues.push({kind:'call',ordinal,code:record(item)?'unresolved_role':'invalid_record',payload:item});
      if(record(item)&&Array.isArray(item.turns))turnCount+=item.turns.length;
      return;
    }
    if(Object.hasOwn(item,'turns')&&!Array.isArray(item.turns)){
      issues.push({kind:'call',ordinal,code:'invalid_turns',payload:item});
      return;
    }
    const {turns:rawTurns,...payload}=item;
    const row=callId(payload,ordinal);
    const values=Array.isArray(rawTurns)?rawTurns:[];
    const turnId=sequence(values,digest,'call:'+ordinal);
    turnCount+=values.length;
    const turns=values.flatMap((turn,index)=>{
      if(record(turn))return [turnId(turn,index)];
      issues.push({kind:'call_turn',ordinal:turnIssueOrdinal++,code:'invalid_record',payload:{callOrdinal:ordinal,turnOrdinal:index,value:turn}});
      return [];
    });
    const key=JSON.stringify([role,item.id]);
    const endMessage=endMessages.get(key);
    const ambiguous=endMessage!==undefined&&((callCounts.get(key)??0)>1||endMessage===null);
    if(ambiguous){
      ambiguousCallLinks++;
      issues.push({kind:'call_link',ordinal,code:(callCounts.get(key)??0)>1
        ?'ambiguous_legacy_call_id':'ambiguous_legacy_call_end',payload:{role,legacyId:item.id}});
    }
    calls.push({...row,role,turns,endMessageId:ambiguous?null:endMessage??null});
  });
  return {messages,calls,issues,summary:{
    sourceMessages:messageValues.length,sourceCalls:callValues.length,sourceTurns:turnCount,
    messages:messages.length,calls:calls.length,turns:calls.reduce((total,call)=>total+call.turns.length,0),quarantined:issues.length-ambiguousCallLinks,ambiguousCallLinks,
    remappedMessages:messages.filter(row=>row.legacyId!==JSON.stringify(row.id)).length,
    remappedCalls:calls.filter(row=>row.legacyId!==JSON.stringify(row.id)).length,
    remappedTurns:calls.reduce((total,call)=>total+call.turns.filter(row=>row.legacyId!==JSON.stringify(row.id)).length,0)
  }};
}
