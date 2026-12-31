import {z} from 'zod';
import {contactText} from './agent-runtime.ts';
import {fail} from '../contracts.ts';
import {outreachContext,trimOutreachTurn} from '../context.ts';
import {wakeControlsV1} from '../prompts.ts';
import {cancelCommand,planCommand,rhythmCommand,wakeCommand,type WakeCommand} from './wake-policy.ts';
import type {WakeTurn} from './wake-service.ts';
import {safeSenseText} from './sense-text.ts';

type WakeRecord={id:string};
// Keep all grant and refusal checks bound to the original context. Only this
// outbound copy is reduced, with whole records and the current trigger first.
export function wakeRequest(input:Parameters<typeof outreachContext>[0],turn:WakeTurn,limit:32000|48000){
  const base=outreachContext(input,undefined,true)?.payload??{...input};
  const wake={...turn.context} as Record<string,unknown>&{pending?:WakeRecord[];missed?:WakeRecord[]};
  const payload={...base,wake};
  const size=(value:object)=>Buffer.byteLength(JSON.stringify(value));
  const tooLarge=()=>size({...payload,wake:undefined})>32000||size(payload)>limit;
  if(tooLarge()){
    const {pending,missed}=wake;
    if(pending)wake.pending=[];
    if(missed)wake.missed=[];
    delete wake.diagnostics;
    for(const key of ['insights','worldbook','characterActivity'] as const){
      if(!tooLarge())break;
      delete payload[key];
    }
    while(tooLarge()&&payload.history&&payload.history.length>1){
      const rest=trimOutreachTurn(payload.history);
      if(rest===payload.history)break;
      payload.history=rest;
    }
    if(tooLarge()&&payload.character){
      const character:Record<string,unknown>={...payload.character};
      payload.character=character;
      for(const key of Object.keys(character).filter(k=>k!=='name').sort((a,b)=>size([character[b]])-size([character[a]]))){
        if(!tooLarge())break;
        delete character[key];
      }
    }
    for(const key of ['custom','modeReason','inclination','factors','sources']){
      if(!tooLarge())break;
      delete wake[key];
    }
    // A single oversized message is omitted intact. The saved transcript,
    // tool selection and authorization still use its complete original text.
    if(tooLarge())payload.history=[];
    if(tooLarge())return;
    let room=limit-size(payload);
    function include(records?:WakeRecord[],shown?:WakeRecord[]){
      if(!records||!shown)return;
      for(const item of records){
        const cost=size(item)+Number(shown.length>0);
        if(cost>room)break;
        shown.push(item);
        room-=cost;
      }
    }
    include(missed,wake.missed);
    include(pending,wake.pending);
  }
  return {payload,request:JSON.stringify(payload),shownMissed:wake.missed?.map(m=>m.id)??[]};
}

// The same private turn can pre-read an authorized device observation.
// Apply the persistence boundary in every scene that accepts a model command.
function safeControl(command:WakeCommand){
  return command.action==='cancel'||safeSenseText(command.action==='schedule'?command.note:command.reason);
}
const all=wakeCommand.refine(safeControl),plan=planCommand.refine(safeControl),rhythm=rhythmCommand.refine(safeControl);

// A separate schema for each grant keeps unavailable controls out of the model's catalog.
export function wakeSchema(turn?:WakeTurn){
  if(turn?.cancelOnly)return cancelCommand;
  if(turn?.plan)return turn.rhythm?all:plan;
  if(turn?.rhythm)return rhythm;
}

export function wakeGuidance(turn:WakeTurn,chat=false){
  const p=wakeControlsV1;
  return p.context+(!wakeSchema(turn)?'':(chat?p.chat:p.proactive)+
    (turn.plan?(chat?p.chatPlan:p.plan):'')+(turn.plan||turn.cancelOnly?p.cancel:'')+
    (turn.rhythm?(chat?p.chatRhythm:p.rhythm):''));
}

// Only an authorized command with ordinary field errors may be dropped. A
// wrong action, extra fields, sensitive text or mixed writes remain invalid.
function malformedControl(value:unknown,turn?:WakeTurn){
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const result=wakeSchema(turn)?.safeParse(value);
  if(!result||result.success)return false;
  const content='note' in value?value.note:'reason' in value?value.reason:undefined;
  if(typeof content==='string'&&!safeSenseText(content))return false;
  return result.error.issues.every(issue=>issue.path.length&&issue.path[0]!=='action'&&
    ['invalid_type','too_small','too_big','invalid_value','invalid_format'].includes(issue.code));
}
export function plainWakeReply(value:unknown,turn?:WakeTurn){
  if(value&&typeof value==='object'&&'reply' in value&&'wakeControl' in value&&
      Object.keys(value).every(key=>['reply','insights','quotes','reaction','stickerIndex','wakeControl'].includes(key))){
    const {wakeControl,...reply}=value;
    // Leave every other field intact for the complete finish_private_reply
    // validator. Never turn a mixed write into a plain reply.
    if(malformedControl(wakeControl,turn))return reply;
  }
  return value;
}

// Only a complete, unambiguous proactive decision can request a control change.
// Validate the remaining answer with the ordinary skip/send parser before committing it.
export function wakeAnswer(value:unknown,turn?:WakeTurn):{answer:unknown;command?:WakeCommand}{
  if(!turn||!value||typeof value!=='object'||!Object.hasOwn(value,'wakeControl'))return {answer:value};
  const {wakeControl,...answer}=value as Record<string,unknown>;
  const command=wakeSchema(turn)?.safeParse(wakeControl);
  if(Object.keys(answer).some(k=>k!=='decision'&&k!=='text'&&k!=='media'&&k!=='stickerIndex')||
    (answer.decision!=='skip'&&answer.decision!=='send'))return fail(502,'invalid_upstream_reply');
  if(!command?.success){
    if(malformedControl(wakeControl,turn))return {answer};
    return fail(502,'invalid_upstream_reply');
  }
  return {answer,command:command.data};
}

const line=contactText(200).refine(s=>safeSenseText(s)&&
  !/(?:chain.of.thought|system prompt|reasoning|analysis|思维链|推理过程|推理過程|系统提示|系統提示|分析[:：])/iu.test(s));
const heartSchema=z.strictObject({first:line,third:line.optional()}).refine(h=>Array.from(h.first+(h.third??'')).length<=100);
export type WakeHeart=z.infer<typeof heartSchema>;

export function readWakeReply(output:string,turn?:WakeTurn,allowHeart=true,allowBoard=false){
  const value=JSON.parse(output);
  if(allowBoard&&value&&typeof value==='object'&&Object.hasOwn(value,'desktopNote')){
    const {desktopNote,heart,...answer}=value;
    return {...wakeAnswer(answer,turn),heart:allowHeart?heartSchema.safeParse(heart).data:undefined,
      desktopNote:contactText(120).safeParse(desktopNote).data};
  }
  if(!allowHeart||!value||typeof value!=='object'||!Object.hasOwn(value,'heart'))
    return {...wakeAnswer(value,turn),heart:undefined};
  const {heart,...reply}=value;
  return {...wakeAnswer(reply,turn),heart:heartSchema.safeParse(heart).data};
}
