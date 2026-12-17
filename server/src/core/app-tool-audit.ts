import {randomUUID} from 'node:crypto';
import {classify} from './app-tool-policy.ts';

type Phase='requested'|'confirmed'|'dispatched'|'accepted'|'rejected'|'unknown'|'cancelled'|'completed';
export type AuditSink=(row:Readonly<{trace:string;phase:Phase;name?:string;action?:string;risk?:number;reason:string;elapsedMs:number}>)=>void;
const reasons=new Set(['tool_confirmation_required','tool_confirmation_denied','tool_confirmation_stale',
  'tool_duplicate_write','tool_write_conflict','tool_write_limit','tool_guard_capacity','tool_result_invalid',
  'invalid_tool_result_schema','invalid_tool_arguments','app_tool_permission_denied','tool_connection_expired',
  'tool_cancelled','tool_failed','tool_timed_out','tool_result_too_large','duplicate_or_unknown_tool_call']);

export function auditTrail(sink?:AuditSink,trace=randomUUID()){
  const start=performance.now();
  return (phase:Phase,call?:{name:string;arguments:Record<string,unknown>},reason='ok')=>{
    if(!sink)return;
    let fields;
    try{if(call)fields=classify(call.name,call.arguments);}catch{/* Unknown identifiers must never reach the sink. */}
    try{
      sink(Object.freeze({trace,phase,...fields,reason:reason==='ok'||reasons.has(reason)?reason:'denied',
        elapsedMs:Math.round(performance.now()-start)}));
    }catch{/* A diagnostic sink must not change execution or cause a replay. */}
  };
}
