import {materialRows,materials} from './catalog.ts';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {fail} from '../contracts.ts';
import {ContextBuilder} from '../context.ts';
import {memoryPromptsV1} from '../prompts.ts';
import {memoryPrivacyBoundary} from '../core/tool-selection.ts';
import {cursorOf,originalInput,sourceWindow,validOriginals,type Cursor,type Original} from './source-window.ts';
import {hash,type Bucket} from './ob.ts';
import {detailsFor,evidenceGuard,knownFacts} from './facts.ts';
import type {MemoryWriter} from './jobs.ts';
import type {MidtermInput,MidtermRead} from './midterm.ts';

const column=z.string().trim().min(1).max(48);
export const stageOptions=z.strictObject({enabled:z.boolean(),care:z.boolean(),
  countThreshold:z.int().min(0).max(40).optional(),windowPercent:z.int().min(1).max(100).optional(),
  dialogueReview:z.boolean().optional(),reviewTitle:z.string().max(48).optional(),
  rules:z.string().max(300).optional(),guidance:z.array(z.string().max(100)).max(8).optional(),
  columns:z.array(column).min(1).max(8).refine(c=>new Set(c).size===c.length)})
  .refine(s=>!s.guidance||s.guidance.length===s.columns.length);
const sources=z.array(z.string().min(1).max(256)).min(1).max(40);
const text=z.string().trim().min(1).max(400);
const section=z.strictObject({column,text,sources});
const event=z.strictObject({topic:z.string().trim().min(2).max(50),text,sources,
  state:z.enum(['waiting','planned','promised','resolved','cancelled']),on:z.iso.date().optional()});
export const stageOutput=z.strictObject({sections:z.array(section).max(8),events:z.array(event).max(6)});
type Result=z.infer<typeof stageOutput>;
type Topic=Result['events'][number];
type Content={sections:Omit<Result['sections'][number],'sources'>[];events:Omit<Topic,'sources'>[]};
type Prior={reference:string;title:string;content:string;domain:string[];details?:object};
export type StageInput={columns:string[];messages:ReturnType<typeof originalInput>[];previous?:Content;related?:Prior[];
  preferences?:{rules?:string;guidance?:string[]}};
export type StageScope={role:string;job:string;check:()=>void;signal:AbortSignal};
type Model=(data:StageInput,auth:StageScope)=>Promise<Result>;
type Cite={id:string;revision:number};
type Basis={messages:Cite[];records:{id:string;digest:string}[]};
type ActivityEnd={topic:string;waiting?:Topic};
type Phase={id:string;at:number;end:Cursor;columns:string[];result:Result;basis:Basis;activityEnds?:ActivityEnd[];reviewCount?:number};
type State={cursor?:Cursor;active?:Phase;pending?:Phase;high?:boolean;pressure?:boolean;
  failed?:number;retryAt?:number;rebuild?:boolean;last?:number};
const mergeDelay=300000,day=86400000;
const bytes=(v:unknown)=>Buffer.byteLength(JSON.stringify(v));
const normalized=(s:string)=>s.normalize('NFKC').trim().toLowerCase();
const shared=/一起|我们俩|咱们|\b(?:together|our plans?|we agreed)\b/iu;
const anticipation=/期待|盼|希望|\b(?:excited|hope|looking forward)\b/iu;
const concern=/担心|害怕|紧张|焦虑|不安|\b(?:worried|nervous|anxious|afraid)\b/iu;
const promise=/答应|约好|承诺|说好了|\b(?:promised?|agreed|owe you)\b/iu;
const important=/重要|终于|一定要|结果出了|对我来说|\b(?:important|finally|means a lot|got the results?)\b/iu;
const completed=/(?:结束了|已经结束了?|收到了?结果|有结果了|出结果了|结果出来了|通过了|没过(?!多久)|没通过|完成了|做完了|录取了|落选了|兑现了|\b(?:finished|completed|passed|failed|resolved|got the results?|heard back|got the job)\b)/iu;
const cancelled=/(?:取消了|取消啦|已经取消了?|不去了|作废了|\b(?:cancelled|canceled|called off)\b)/iu;
const urgent=(s:string)=>[promise,important,concern,anticipation,completed,cancelled].some(p=>p.test(s));
const privateMood=/(?:好累|很累|太累|没力气|难受|别问|先别|不想聊|别提|不要提|安静|陪陪我|难过|烦死|\b(?:tired|exhausted|upset|leave me|let me be|no questions|do not ask|don't ask)\b)/iu;
const conversational=/(?:聊聊|聊天|有空|下班|忙完|回来了|回到家|今天怎么样|说点什么|\b(?:chat|talk|how are you|free now|back home|finished work)\b)/iu;
const recalled=/(?:之前|近况|这段时间|最近我们|还记得|\b(?:remember|catch up|lately|last time)\b)/iu;
const uncertain=/[?？]|尚未|还没|还在等|有没有|如果|可能|也许|是不是|听说|并未|没有|还未|没能|不确定|没取消|没完成|未完成|要是|假如|会不会|希望|吗|嘛|\b(?:maybe|might|perhaps|if|unless|not|never|still waiting|could|wish|hope|whether|no longer)\b|n['’]t\b/iu;
const planChanged=/(?:改到|改为|改期|\b(?:rescheduled|changed to|moved to)\b)/iu;
const optOut=/不想再提|先别问|别再问|\b(?:do not|don['’]t) ask\b/iu;
// Test the statement about this event, not a question elsewhere in the turn.
// Keep conditions scoped to the sentence even if it contains a comma.
const conditional=/如果|要是|假[如设設定使]|设想|试想|倘[若使]|万一|即使|哪怕|的话|除非|是不是真的|真的吗|没说|以为|\b(?:if|unless|whether|suppose|supposing|assume|assuming|imagine|pretend|hypothetically|thought)\b/iu;
const adjacent=(s:string)=>s.length<=36&&/^(?:\s|已经?|这次|那次|这场|那场|终于|今天|刚刚?|顺利|被|也|才|都|我|的|这份|\b(?:a|the|this|that|my|our|has|have|had|was|is|been|got|finally|now|officially|already|just|successfully|today|from|for|about)\b)*$/iu.test(s);
// "Finished my interview prep" has a different object from "finished my interview".
const endsHere=(s:string)=>/^(?:了|啦|啊|呀|呢|哦|咯|today|yesterday|just now|this morning|this afternoon|this evening)?[。.!;”"’]*$/iu.test(s.trim());
// Finishing the interview need not settle the decision. Only an adjacent
// statement of uncertainty qualifies, not a wait for an unrelated delivery.
const activity=/结束|完成|做完|\b(?:finished|completed)\b/iu;
function awaitingDecision(text:string,topic:string){
  // Only the first unambiguous waiting statement can qualify an activity.
  // Keep qualifiers for other people and other events ("my sister's results",
  // "delivery notification") so they cannot match a bare result or notice.
  const line=normalized(text).replace(/^(?:但(?:是)?|不过|可是|而且|but\b|and\b)\s*/u,'')
    .replace(topic+'的','').replace(topic,'').replace(/\s+/gu,' ').trim();
  const n=line.replace(/^(?:我们|我)?的?(?:现在|目前|暂时)?/u,'');
  return /^(?:(?:正在|还在|还要|仍在|仍然在|在)?等(?:待|着)?|(?:还没|尚未|还未|没)(?:有)?(?:出|收到|等到)?)(?:(?:公司|对方|学校|他们|医院)的?)?(?:结果|通知|回音|答复|消息|回复|回信)/u.test(n)||
    /^(?:结果|通知|消息|回复|回音|答复)(?:还没|尚未|没|还未|仍未)(?:有)?(?:出来|出|到|收到|有|公布|下来)/u.test(n)||
    /^(?:(?:i(?:['’]m| am)?|we(?:['’]re| are)?|am|are)\s+)?(?:still\s+)?waiting\s+(?:to hear back|for\s+(?:(?:the|a|my|our)\s+)?(?:results?|decision|answer|reply|news)\b)/u.test(line)||
    /^(?:(?:i|we) )?(?:have not|haven['’]t) (?:heard back|received (?:the )?(?:results?|decision|answer|reply))(?: yet)?[.!]*$/u.test(line)||
    /^(?:(?:the|my|our) )?(?:results?|decision|reply) (?:is|are)(?: still)?(?: pending|(?: not|n['’]t) (?:in|out|available))\b/u.test(line);
}
function followingUser(messages:StageInput['messages'],i:number,after:string){
  for(let j=i+1;j<messages.length;j++)if(messages[j].author==='user')return messages[j].text;
  return after;
}
// Only a first-person or neutral lead can confirm an unqualified topic.
// A different owner must be part of the quoted topic itself.
const speakerLead=(s:string)=>s.length<=64&&adjacent(s.replace(
  /(?:收到|接到)了?通知|刚才|这回|这周|上周|下周|昨[天晚]|前天|今早|上午|下午|晚上|早上|这个|咱们|我们|本人|把|\b(?:(?:i|we)(?:['’]ve)?|yesterday|morning|afternoon|evening|last week)\b/giu,' '));
function* mentions(text:string,topic:string){
  const sentences=normalized(text).split(/(?<=[。.!?;\n])/u);
  for(const [s,sentence] of sentences.entries()){
    // "As for my sister, ..." supplies the subject of the next clause.
    // An explicit first-person statement or a new sentence resets it.
    let thirdPerson=false;
    const clauses=sentence.split(/[,、]|但(?:是)?|而且|不过|然后|可是|\b(?:and|but|while|then)\b/iu).filter(s=>s.trim());
    for(const [i,clause] of clauses.entries()){
      const at=clause.indexOf(topic);
      if(at<0){
        const subject=/^(?:至于|至於|说到|说起|关于|对于|讲到|轮到|as for |regarding |speaking of )(.{1,48})$/iu.exec(clause.trim());
        if(subject)thirdPerson=!/^(?:我|我们|本人|我自己|me|myself|us)$/iu.test(subject[1].trim());
        continue;
      }
      const before=clause.slice(0,at),after=clause.slice(at+topic.length);
      if(/^[a-z]/u.test(topic)&&/[\w-]$/u.test(before)||/[a-z]$/u.test(topic)&&/^[\w-]/u.test(after))continue;
      if(/(?:我的|本人的|我们|我(?:已经|刚刚?|终于)?(?:通过了?|完成了?|取消了?))|\b(?:i|my|we|our)\b/iu.test(before))thirdPerson=false;
      yield {before,after,clause,sentence,thirdPerson,next:clauses[i+1]??sentences[s+1]??''};
    }
  }
}
function otherOwner(text:string,topic:string){
  let other=false;
  for(const {before,thirdPerson} of mentions(text,topic)){
    if(thirdPerson){other=true;continue;}
    const verb=completed.exec(before)??cancelled.exec(before);
    const lead=verb?before.slice(0,verb.index):before;
    if(speakerLead(lead)||/(?:我|我们|咱们|本人)的\s*$/u.test(lead))return false;
    if(!verb&&!/(?:的|['’]s|(?:^|\s)(?:his|her|their|your))\s*$/iu.test(lead))return false;
    other=true;
  }
  return other;
}
function affirms(text:string,topic:string,signal:RegExp,following=''){
  let finished=false;
  for(const {before,after,clause,sentence,next,thirdPerson} of mentions(text,topic)){
    if(thirdPerson||conditional.test(sentence)||uncertain.test(clause))continue;
    const left=signal.exec(before),right=signal.exec(after);
    const direct=left&&speakerLead(before.slice(0,left.index))&&adjacent(before.slice(left.index+left[0].length))&&endsHere(after)?left:
      right&&speakerLead(before)&&adjacent(after.slice(0,right.index))&&
        (signal===planChanged||endsHere(after.slice(right.index+right[0].length)))?right:undefined;
    if(!direct)continue;
    if(!activity.test(direct[0]))return 'ended';
    if(!awaitingDecision(next,topic)&&!awaitingDecision(following,topic))finished=true;
  }
  return finished?'activity':undefined;
}
function changes(text:string,topic:string,following=''){
  const ending=affirms(text,topic,cancelled)??affirms(text,topic,completed,following);
  if(ending)return ending;
  if(affirms(text,topic,planChanged))return 'changed';
  for(const {clause,thirdPerson} of mentions(text,topic))if(!thirdPerson&&optOut.test(clause))return 'changed';
}
function* laterPages(w:MemoryWriter,role:string,after:Cursor){
  for(;;){
    const page=sourceWindow(w,role,{after,limit:200,stage:true});
    yield page;
    if(page.length<200)return;
    // Move past the raw page even when every message in it was withdrawn.
    after=cursorOf(page.at(-1)!);
  }
}
// This local check never extends the request, the cursor or the model's proof.
// Later text may disqualify a conclusion but cannot prove a positive outcome.
function nextStatement(w:MemoryWriter,role:string,after:Cursor){
  for(const page of laterPages(w,role,after)){
    const next=page.find(m=>!m.reason&&m.author==='user');
    if(next)return next.text;
  }
  return '';
}
function staleTopics(w:MemoryWriter,role:string,phase:Phase,turn:string){
  const topics=phase.result.events.map(e=>normalized(e.topic)),stale=new Set<string>();
  if(!topics.length)return stale;
  for(const page of laterPages(w,role,phase.end)){
    for(const m of page){
      if(m.reason||m.author!=='user')continue;
      const text=normalized(m.text);
      for(const topic of topics)if(text.includes(topic)){
        const other=otherOwner(text,topic);
        if(m.turn===turn?other||changes(text,topic):!other)stale.add(topic);
      }
      if(stale.size===topics.length)return stale;
    }
  }
  return stale;
}
function content(result:Result):Content{
  return {sections:result.sections.map(({column,text})=>({column,text})),
    events:result.events.map(({topic,text,on,state})=>({topic,text,on,state}))};
}
function proof(result:Result,packet:StageInput,after:string){
  const columns=new Set<string>(),events=new Set<string>();
  for(const r of [...result.sections,...result.events]){
    if(r.sources.some(id=>!packet.messages.some(m=>m.id===id))||memoryPrivacyBoundary(r.text))throw Error('Invalid summary evidence');
    if('column' in r){
      if(!packet.columns.includes(r.column)||columns.has(r.column))throw Error('Unknown or duplicate column');
      columns.add(r.column);
    }else{
      const topic=normalized(r.topic);
      const evidence=packet.messages.filter(m=>r.sources.includes(m.id)).map(m=>normalized(m.text));
      if(!evidence.some(s=>s.includes(topic))||r.on&&!evidence.some(s=>s.includes(r.on!))||events.has(topic))
        throw Error('Unverified event');
      const closure=r.state==='resolved'?completed:r.state==='cancelled'?cancelled:undefined;
      if(closure){
        const i=packet.messages.findLastIndex(m=>m.author==='user'&&normalized(m.text).includes(topic));
        const latest=packet.messages[i];
        if(!latest||!r.sources.includes(latest.id)||!affirms(latest.text,topic,closure,followingUser(packet.messages,i,after)))
          throw Error('Unverified outcome');
      }
      events.add(topic);
    }
  }
}
// The prior phase has already passed review and remains evidence-bound.
// A missing update never marks an outstanding commitment as finished.
const closed=(e:Topic)=>e.state==='resolved'||e.state==='cancelled';
function extend(next:Result,messages:StageInput['messages'],previous:Phase|undefined,after:string,activityEnds:ActivityEnd[]):Result{
  const prior=previous?.result??{events:[],sections:[]};
  const topics=new Set([...prior.events,...next.events].map(e=>normalized(e.topic)));
  const changed=new Set<string>(),ended=new Set<string>();
  for(const topic of topics){
    for(const [i,m] of messages.entries()){
      if(m.author!=='user'||!normalized(m.text).includes(topic))continue;
      const following=followingUser(messages,i,after);
      const update=changes(m.text,topic,following);
      if(update==='activity'&&!following&&!changed.has(topic)){
        // The next user statement may arrive after generation or during review.
        // Keep only an already supported open event, never a new inferred fact.
        const waiting=prior.events.find(e=>normalized(e.topic)===topic&&!closed(e));
        activityEnds.push({topic,waiting});
      }
      if(update==='ended'||update==='activity')ended.add(topic);
      if(update)changed.add(topic);
    }
  }
  // An omitted update and an explicitly repeated waiting prompt must both
  // yield to a first-hand outcome. Never manufacture a resolution from it.
  const events=next.events.filter(e=>closed(e)||!ended.has(normalized(e.topic)));
  const sections=next.sections.filter(s=>![...ended].some(topic=>normalized(s.text).includes(topic)&&
    !events.some(e=>normalized(e.topic)===topic&&closed(e))));
  return {
    sections:[...sections,...prior.sections.filter(s=>!sections.some(n=>n.column===s.column)&&
      ![...changed].some(topic=>normalized(s.text).includes(topic)))].slice(0,8),
    events:[...events,...prior.events.filter(e=>!changed.has(normalized(e.topic))&&
      !events.some(n=>normalized(n.topic)===normalized(e.topic)))].slice(0,6)
  };
}

function significance(event:Topic,all:Original[]){
  const about=all.filter(m=>m.author==='user'&&normalized(m.text).includes(normalized(event.topic)));
  const signal=about.map(r=>r.text).join('\n');
  const repeated=new Set(about.map(m=>m.turn??m.id)).size;
  const score=1+Number(shared.test(signal))+Number(promise.test(signal))*2+Number(anticipation.test(signal))*2+
    Number(concern.test(signal))*2+Number(important.test(signal))*3+Math.min(2,Math.max(0,repeated-1));
  return Math.min(10,score);
}

export class Stages{
  private running=new Map<string,{controller:AbortController;done:Promise<void>}>();
  private closed=false;
  constructor(private w:MemoryWriter,private model?:Model){}
  async shutdown(){
    this.closed=true;
    for(const entry of this.running.values())entry.controller.abort();
    await Promise.allSettled([...this.running.values()].map(x=>x.done));
  }
  cancel(role:string){this.running.get(role)?.controller.abort()}
  private state(role:string):State{
    const row=this.w.db.prepare('SELECT value FROM memory_stages WHERE role_id=?').get(role);
    return JSON.parse(String(row?.value??'{}'));
  }
  private save(role:string,state:State){
    const w=this.w;
    w.repo.transaction(()=>w.db.prepare('INSERT INTO memory_stages VALUES(?,?) ON CONFLICT(role_id) DO UPDATE SET value=excluded.value')
      .run(role,JSON.stringify(state)));
  }
  private valid(role:string,phase:Phase){
    const w=this.w;
    if(!validOriginals(w,role,phase.basis.messages,{stage:true}))return false;
    if(w.account){
      const current=new Map(materialRows(materials(w,role,phase.basis.records.map(r=>r.id)),false,false).map(r=>[r.id,w.digest(role,r)]));
      return phase.basis.records.every(r=>current.get(r.id)===r.digest);
    }
    const allowed=evidenceGuard(w,role);
    const access=w.db.prepare("SELECT 1 FROM memory_clearance WHERE role_id=? AND bucket=? AND digest=? AND decision='native'");
    return phase.basis.records.every(r=>allowed(r.id)&&!!access.get(role,r.id,r.digest));
  }
  private checked(role:string,persist=true){
    const state=this.state(role),settings=this.w.permissions(role).value.stage;
    let changed=false;
    for(const key of ['active','pending'] as const){
      const phase=state[key];
      if(phase&&(!isDeepStrictEqual(phase.columns,settings?.columns)||!this.valid(role,phase))){
        delete state[key];state.rebuild=true;changed=true;
        if(key==='active')delete state.cursor;
      }else if(phase?.activityEnds?.length){
        const following=nextStatement(this.w,role,phase.end);
        if(!following)continue;
        for(const {topic,waiting} of phase.activityEnds){
          if(!awaitingDecision(following,topic))continue;
          phase.result.events=phase.result.events.filter(e=>normalized(e.topic)!==topic);
          phase.result.sections=phase.result.sections.filter(s=>!normalized(s.text).includes(topic));
          if(waiting&&phase.result.events.length<6)phase.result.events.push(waiting);
        }
        delete phase.activityEnds;
        changed=true;
      }
    }
    if(changed){delete state.failed;delete state.retryAt;if(persist)this.save(role,state);}
    return state;
  }
  invalidateRecord(role:string,id:string){
    this.cancel(role);
    const state=this.state(role);
    for(const key of ['active','pending'] as const)if(state[key]?.basis.records.some(r=>r.id===id)){
      delete state[key];state.rebuild=true;
      if(key==='active')delete state.cursor;
    }
    if(state.rebuild)this.save(role,state);
  }
  pressure(role:string,input?:number,window?:number|null){
    const options=this.w.permissions(role).value.stage;
    if(!options?.enabled||!window||input===undefined||input<0)return;
    const state=this.state(role);
    const high=input*100>=window*(options.windowPercent??70);
    if(!!state.high===high)return;
    state.high=high;
    if(high)state.pressure=true;
    this.save(role,state);
  }
  conversation(role:string,message:string){
    const {read,value}=this.w.permissions(role);
    if(!this.w.account||!read||!value.retrieve||!value.stage?.enabled)return;
    const phase=this.checked(role,false).active;
    if(!phase||!phase.result.sections.length)return;
    const {ordinal,bubble,id}=phase.end;
    const before=this.w.db.prepare('SELECT 1 FROM messages WHERE role_id=? AND id=? AND (ordinal,bubble,id)>(?,?,?)');
    if(!before.get(role,message,ordinal,bubble,id))return;
    const text=JSON.stringify(phase.result.sections.map(({column,text})=>({column,text})));
    const review=phase.reviewCount&&value.stage.dialogueReview?this.review(role,phase,value.stage.reviewTitle):undefined;
    return {text,review,end:phase.end,verify:()=>{
      const policy=this.w.permissions(role);
      if(!policy.read||!policy.value.retrieve||!policy.value.stage?.enabled)return false;
      const current=this.checked(role,false).active;
      return current?.id===phase.id&&isDeepStrictEqual(current.result,phase.result)&&
        (!review||policy.value.stage.dialogueReview===true&&this.review(role,current,policy.value.stage.reviewTitle)===review);
    }};
  }
  private review(role:string,phase:Phase,title?:string){
    // Keep references only. Reconstruct excerpts from the current, verified messages.
    const ids=phase.basis.messages.slice(-phase.reviewCount!).map(m=>m.id);
    const rows=sourceWindow(this.w,role,{ids});
    if(rows.length!==ids.length||rows.some(r=>r.reason))return;
    const entries=[];
    let remaining=4096;
    for(const row of rows.reverse()){
      const {author,text}=originalInput(row);
      const [head,tail]=author==='user'?[240,96]:[280,120];
      const chars=Array.from(text);
      const entry=chars.length>head+tail+3?
        {author,head:chars.slice(0,head).join(''),tail:chars.slice(-tail).join('')}:{author,text};
      remaining-=bytes(entry)+1;
      if(remaining<0)break;
      entries.unshift(entry);
    }
    if(entries.length)return JSON.stringify({title:title||'Dialogue review',entries});
  }
  private available(role:string){
    const {auto,value}=this.w.permissions(role);
    return !!(this.model&&!this.closed&&auto&&(value.write||value.review)&&value.stage?.enabled&&this.w.mayExtract(role));
  }
  private messages(role:string,state:State,threshold:number,limit:number){
    const pages=state.cursor?laterPages(this.w,role,state.cursor):[sourceWindow(this.w,role,{limit:80,stage:true})];
    const messages:Original[]=[],rows:Original[]=[];
    let size=0,full=false;
    for(const page of pages){
      for(const row of page){
        if(row.reason)continue;
        const n=bytes(originalInput(row))+1;
        if(n>14500)continue;
        if(row.author==='user'&&rows.length<Math.max(16,threshold))rows.push(row);
        if(size+n>limit||messages.length===40)full=true;
        if(!full){size+=n;messages.push(row);}
      }
      if(full&&rows.length>=Math.max(16,threshold))break;
    }
    return {messages,rows};
  }
  private due(state:State,rows:Original[],opened:number,threshold:number){
    const users=rows.filter(m=>m.author==='user'),now=Date.now();
    if(!users.length)return false;
    const fresh=users.find(r=>urgent(r.text));
    const stamp=(row:Original)=>row.createdAt>0?Math.min(now,row.createdAt):state.last??now;
    if(state.failed&&opened)return (state.retryAt??0)>opened;
    if(state.rebuild||state.pressure||threshold>0&&users.length>=threshold)return !opened;
    const deadline=Math.min(fresh?stamp(fresh)+mergeDelay:Infinity,stamp(users[0])+day);
    return deadline>opened&&deadline<=now;
  }
  view(role:string,mode:'full'|'validate'='full'){
    const {value,read}=this.w.permissions(role);
    const state=value.stage?.enabled?this.checked(role,!this.w.account):{};
    if(mode==='validate')return;
    const show=(phase:Phase)=>{
      const rows=sourceWindow(this.w,role,{ids:phase.basis.messages.map(m=>m.id)});
      return {id:phase.id,at:phase.at,sections:phase.result.sections,
        events:phase.result.events.map(event=>({...event,significance:significance(event,rows)})),
        sources:phase.basis.messages.length};
    };
    return {running:this.running.has(role),available:this.available(role),failed:!!state.failed,retryStopped:(state.failed??0)>=3,rebuild:!!state.rebuild,
      active:read&&state.active?show(state.active):undefined,pending:state.pending?show(state.pending):undefined};
  }
  originals(role:string,id:string){
    const {read,value}=this.w.permissions(role);
    if(!this.w.account||!read||!value.retrieve||!value.stage?.enabled)return fail(403,'memory_forbidden');
    const state=this.checked(role,false);
    const phase=[state.active,state.pending].find(x=>x?.id===id);
    if(!phase)return fail(409,'memory_stale');
    const refs=phase.basis.messages;
    const rows=sourceWindow(this.w,role,{ids:refs.map(m=>m.id),stage:true});
    if(rows.length!==new Set(refs.map(m=>m.id)).size||rows.some(m=>m.reason))return fail(409,'memory_stale');
    return {stage:id,originals:rows.map(({id,revision,author,text,createdAt})=>({id,revision,author,text,createdAt}))};
  }
  decide(role:string,id:string,approve:boolean){
    const state=this.checked(role),pending=state.pending;
    if(!this.available(role)||!pending||id!==pending.id||this.running.has(role))return fail(409,'memory_job_state');
    if(approve)state.active=pending;
    state.cursor=pending.end;
    delete state.pending;
    this.save(role,state);
  }
  // Manual and scheduled triggers share one operation, one review and one cursor.
  generate(role:string,manual=false,authorize?:()=>unknown,signal?:AbortSignal,opened=0):Promise<void>|undefined{
    const running=this.running.get(role);
    if(running)return running.done;
    if(!this.available(role)||!this.w.modelReady('memory-summary')){
      if(manual)return fail(403,'memory_extraction_paused');
      return;
    }
    const w=this.w,policy=w.permissions(role),state=this.checked(role,!opened);
    if(state.pending||!manual&&state.failed&&(!policy.value.retry||state.failed>=3||(state.retryAt??0)>Date.now()))return;
    const {countThreshold=16,columns,rules,guidance}=policy.value.stage!;
    const preferences=rules||guidance?.some(Boolean)?{rules,guidance}:undefined;
    const limit=Math.min(15000,20000-bytes({columns,preferences,messages:[]}));
    const {messages,rows}=this.messages(role,state,countThreshold,limit);
    if(!messages.length||!manual&&!this.due(state,rows,opened,countThreshold))return;
    // Prefer a shorter contiguous prefix over losing the verified prior summary.
    // If even one whole message cannot fit with it, keep the original fallback.
    if(policy.read&&policy.value.retrieve&&state.active&&state.active.basis.records.length<=60){
      const previous=content(state.active.result);
      const capacity=320-state.active.basis.messages.length;
      let left=20000-bytes({columns,preferences,previous,messages:[]}),fit=0;
      for(const message of messages){
        left-=bytes(originalInput(message))+(fit?1:0);
        if(left<0||fit>=capacity)break;
        fit++;
      }
      if(fit>0)messages.length=fit;
    }
    // Only the processed prefix advances the cursor. Leave the rest for the next summary.
    const batch=manual&&(state.failed??0)>=3?messages.slice(0,Math.ceil(messages.length/2)):messages;
    w.prepareWrite();
    const controller=new AbortController();
    const active=signal?AbortSignal.any([controller.signal,signal]):controller.signal;
    const done=this.run(role,manual,state,batch,active,preferences,authorize).finally(()=>this.running.delete(role));
    this.running.set(role,{controller,done});
    return done;
  }
  private async run(role:string,manual:boolean,state:State,messages:Original[],signal:AbortSignal,preferences:StageInput['preferences'],authorize?:()=>unknown){
    const w=this.w,policy=w.permissions(role),job=randomUUID();
    const columns=policy.value.stage!.columns;
    const packet:StageInput={columns,messages:messages.map(originalInput),...preferences&&{preferences}};
    const added=messages.map(({id,revision})=>({id,revision}));
    const basis:Basis={messages:added,records:[]};
    const read=policy.read&&policy.value.retrieve;
    let previous:Phase|undefined;
    if(read&&state.active&&state.active.basis.messages.length+messages.length<=320&&state.active.basis.records.length<=60){
      const prior=content(state.active.result);
      if(bytes({...packet,previous:prior})<=20000){
        previous=state.active;
        packet.previous=prior;
        basis.messages=[...state.active.basis.messages,...added];
        basis.records=[...state.active.basis.records];
      }
    }
    const check=()=>{
      signal.throwIfAborted();
      authorize?.();
      if(!w.active(role)||!this.available(role)||!manual&&!w.mayAutoWrite(role)||!isDeepStrictEqual(w.permissions(role),policy)||
          !this.valid(role,phase))return fail(409,'memory_stale');
    };
    const phase:Phase={id:job,at:Date.now(),end:cursorOf(messages.at(-1)!),columns,basis,result:{sections:[],events:[]}};
    if(w.account&&policy.value.stage?.dialogueReview)phase.reviewCount=messages.length;
    try{
      check();
      if(read&&w.db.prepare('SELECT 1 FROM memory_write_records WHERE role_id=? LIMIT 1').get(role)){
        const snapshot:Bucket[]=w.account?materialRows(materials(w,role)):await w.manager.run(role,job,ob=>ob.list(check));
        check();
        const known=knownFacts(w,role,snapshot,messages,Math.min(20000-bytes(packet),policy.value.budget));
        const metadata=policy.value.structure===false?new Map():detailsFor(w,role,[...known.targets.values()]);
        const related:Prior[]=[];
        for(const item of known.related){
          const bucket=known.targets.get(item.reference)!;
          const next={...item,details:metadata.get(bucket.id)};
          if(bytes({...packet,related:[...related,next]})>20000||bytes([...related,next])>policy.value.budget)continue;
          related.push(next);
          if(!basis.records.some(r=>r.id===bucket.id))basis.records.push({id:bucket.id,digest:w.digest(role,bucket)});
        }
        if(related.length)packet.related=related;
      }
      check();
      if(bytes(packet)>20000)throw Error('Phase input too large');
      const result=stageOutput.parse(await this.model!(packet,{role,job,check,signal}));
      check();
      const last=packet.messages.findLast(m=>m.author==='user');
      const after=last&&activity.test(last.text)?nextStatement(w,role,phase.end):'';
      proof(result,packet,after);
      // A clarification can invalidate an earlier phase even while the next
      // summary contains only assistant replies. Do not overwrite that change.
      const latest=previous?.activityEnds?.length?this.checked(role):this.state(role);
      if(latest.pending||latest.active?.id!==state.active?.id||!isDeepStrictEqual(latest.cursor,state.cursor)||
         previous&&!isDeepStrictEqual(latest.active?.result,previous.result))return fail(409,'memory_stale');
      const activityEnds:ActivityEnd[]=!last&&previous?[...latest.active?.activityEnds??[]]:[];
      phase.result=extend(result,packet.messages,previous,after,activityEnds);
      if(activityEnds.length)phase.activityEnds=activityEnds;
      phase.at=Date.now();
      if(policy.value.review||!policy.value.write)latest.pending=phase;
      else{latest.active=phase;latest.cursor=phase.end;}
      latest.last=phase.at;
      latest.pressure=false;latest.rebuild=false;delete latest.failed;delete latest.retryAt;
      this.save(role,latest);
    }catch(error){
      if(!signal.aborted&&w.active(role)&&isDeepStrictEqual(policy,w.permissions(role))){
        const latest=this.state(role);
        if(!this.valid(role,phase)){latest.rebuild=true;}
        else{
          latest.failed=(latest.failed??0)+1;
          latest.retryAt=Date.now()+60000*2**Math.min(5,latest.failed-1);
        }
        this.save(role,latest);
      }
      throw error;
    }
  }

  private asked(role:string,event:Topic){
    const w=this.w,topic=hash(normalized(event.topic));
    const record=w.db.prepare('SELECT * FROM memory_concerns WHERE role_id=? AND topic=?').get(role,topic);
    if(!record)return false;
    if(record.asked)return true;
    // A proposal, aborted stream or draft is not a conversation. The persisted
    // assistant bubble for this exact attempt must actually mention the subject.
    const replies=w.db.prepare(`SELECT json_extract(payload,'$.text') AS text FROM messages
      WHERE role_id=? AND turn_id=? AND attempt_id=? AND author IN ('char','assistant') AND deleted=0
      AND source_ordinal IS NULL AND replaced_by_attempt IS NULL AND NOT COALESCE(json_extract(payload,'$.revoked'),0)`)
      .all(role,record.turn,record.attempt);
    const followUp=/(?:后来.{0,12}(?:怎样|怎么样)|有.{0,8}(?:消息|结果)了吗|\bhow (?:did .{0,80} go|was .{0,80}\?)|\b(?:any (?:news|updates?)|did you hear back)\b)/iu;
    if(!replies.some(r=>typeof r.text==='string'&&(normalized(r.text).includes(normalized(event.topic))||followUp.test(r.text))))return false;
    w.repo.transaction(()=>w.db.prepare('UPDATE memory_concerns SET asked=? WHERE role_id=? AND topic=?')
      .run(Date.now(),role,topic));
    return true;
  }
  inspect(role:string,turn:string,refs:{id:string;digests:string[]}){
    const {read,value}=this.w.permissions(role);
    if(!read||!value.retrieve||!value.stage?.enabled)return [];
    const phase=this.checked(role,false).active;
    if(!phase||phase.id!==refs.id)return [];
    const stale=staleTopics(this.w,role,phase,turn);
    const rows=[...phase.result.events.filter(e=>!stale.has(normalized(e.topic))),
      ...phase.result.sections.filter(s=>![...stale].some(topic=>normalized(s.text).includes(topic)))];
    return refs.digests.flatMap(digest=>{
      const row=rows.find(r=>hash(r.text)===digest);
      return row?[{title:'Stage summary',text:row.text}]:[];
    });
  }
  recall(role:string,query:string,attempt:string,turn:string,input:MidtermInput,
    context:Parameters<ContextBuilder['addCharacterMemories']>[0],budget:number,count:number):(MidtermRead&{phaseId:string})|undefined{
    const policy=this.w.permissions(role),settings=policy.value.stage;
    if(!settings?.enabled||!policy.read||!policy.value.retrieve||budget<=0||count<=0||memoryPrivacyBoundary(query))return;
    const phase=this.checked(role).active;
    if(!phase)return;
    const originals=sourceWindow(this.w,role,{ids:phase.basis.messages.map(m=>m.id)});
    const q=normalized(query);
    const direct=(s:string)=>q.includes(normalized(s));
    const dayKnown=input.utcOffsetMinutes!==undefined&&input.timeAllowed?.()!==false;
    const today=dayKnown?new Date(Date.now()+input.utcOffsetMinutes!*60000).toISOString().slice(0,10):undefined;
    const low=privateMood.test(q);
    const stale=staleTopics(this.w,role,phase,turn);
    const candidates:{id:string;content:string;domain:string[];score:number;care?:Topic}[]=[];
    for(const [i,e] of phase.result.events.entries()){
      if(stale.has(normalized(e.topic)))continue;
      const score=significance(e,originals),explicit=direct(e.topic);
      const concern=settings.care&&!low&&conversational.test(q)&&score>=3&&dayKnown&&
        (!e.on||e.on<=today!)&&['planned','waiting','promised'].includes(e.state)&&!explicit&&!this.asked(role,e);
      if(explicit&&!low||concern)candidates.push({id:'event-'+i,content:e.text,domain:['event',e.state],
        score:explicit?30+score:score,...(concern?{care:e}:{})});
    }
    const terms=q.match(/[\p{L}\p{N}]{2,}/gu)??[];
    const related=(s:string)=>terms.some(t=>normalized(s).includes(t)||/\p{Script=Han}/u.test(t)&&
      Array.from({length:t.length-1},(_,i)=>t.slice(i,i+2)).some(word=>!['今天','我们','什么','如何'].includes(word)&&s.includes(word)));
    const alreadyIncluded=this.w.account&&context.messages.some(m=>m.content===memoryPromptsV1.conversationSummary+
      JSON.stringify(phase.result.sections.map(({column,text})=>({column,text}))));
    for(const [i,r] of phase.result.sections.entries()){
      if(alreadyIncluded)break;
      if([...stale].some(topic=>normalized(r.text).includes(topic)))continue;
      if(related(r.text)||recalled.test(q)||direct(r.column))
        candidates.push({id:'section-'+i,content:r.text,domain:['phase',r.column],score:12});
    }
    const ranked=candidates.sort((a,b)=>b.score-a.score);
    const first=ranked[0];
    if(!first)return;
    const care=first.care;
    const {selected,tokens}=new ContextBuilder().addCharacterMemories(context,care?[first]:ranked.filter(r=>!r.care),
      budget,Math.min(count,care?1:2),care?memoryPromptsV1.care:memoryPromptsV1.stageRead);
    if(!selected.length)return;
    if(care)this.w.repo.transaction(()=>this.w.db.prepare(`INSERT INTO memory_concerns VALUES(?,?,?,?,?,NULL)
      ON CONFLICT(role_id,topic) DO UPDATE SET attempt=excluded.attempt,turn=excluded.turn,offered=excluded.offered
      WHERE memory_concerns.asked IS NULL`).run(role,hash(normalized(care.topic)),attempt,turn,Date.now()));
    const verify=()=>{
      const current=phase.activityEnds?.length?this.checked(role).active:this.state(role).active;
      if(current?.id!==phase.id||phase.activityEnds?.length&&!isDeepStrictEqual(current.result,phase.result)||
         !this.valid(role,phase)||!isDeepStrictEqual(policy,this.w.permissions(role))||
         care&&input.timeAllowed?.()===false||!isDeepStrictEqual(stale,staleTopics(this.w,role,phase,turn)))return fail(409,'memory_stale');
    };
    return {phaseId:phase.id,texts:selected.map(r=>r.content),tokens,verify};
  }
}
