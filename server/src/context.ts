import {Buffer} from 'node:buffer';
import {z} from 'zod';
import {fail, userBubbles, section, ServiceError, textInput} from './contracts.ts';
import type {Message, ModelParams, TokenSections} from './contracts.ts';
import type {ChatContext,ChatEntry,ChatRef,LocalMemoryRef} from './business/chat-context.ts';
import {isCharacterScene,memoryPromptsV1,privateActivityV1,systemPrompt} from './prompts.ts';

type TextInput = z.infer<typeof textInput>;

// Keep replies with the user message that opened their turn.
export function trimOutreachTurn(history:readonly unknown[]){
  const user=(row:unknown)=>!!row&&typeof row==='object'&&'author' in row&&row.author==='user'&&!('continuation' in row);
  const next=history.findIndex((row,i)=>i>0&&user(row));
  return next>0?history.slice(next):user(history[0])?history:history.slice(1);
}

// Trim only the request copy. The full history still participates in role revalidation.
export function outreachContext(input:{history?:readonly unknown[];character?:{userPersona?:unknown};
  insights?:unknown;characterActivity?:unknown;worldbook?:unknown},managed?:'habit'|'event'|'idle',keepLastTurn=false){
  const limit=managed?16384:32000;
  const payload={...input};
  let request=JSON.stringify(payload);
  const tooLarge=()=>Buffer.byteLength(request)>limit;
  for(const field of ['insights','characterActivity','worldbook'] as const){
    if(!tooLarge())break;
    delete payload[field];
    request=JSON.stringify(payload);
  }
  while(tooLarge()&&payload.history&&payload.history.length>1){
    const rest=trimOutreachTurn(payload.history);
    if(rest===payload.history)break;
    payload.history=rest;
    request=JSON.stringify(payload);
  }
  if(managed&&tooLarge()&&payload.character){
    payload.character={...payload.character,userPersona:undefined};
    request=JSON.stringify(payload);
  }
  if((managed==='habit'||managed==='event'||!managed&&!keepLastTurn&&payload.history?.length)&&tooLarge()){
    payload.history=[];
    request=JSON.stringify(payload);
  }
  if(tooLarge()||managed==='idle'&&!payload.history?.length)return;
  return {request,payload};
}

// Enforce the public contract even for older clients that send private fields.
export function projectMomentInput(input:TextInput,reply:boolean){
  const fields=reply?['post','location','parentComment','responseLanguage']:['responseLanguage'];
  delete input.userAvatar;
  input.persona=Object.fromEntries(Object.entries(input.persona??{}).filter(([key])=>
    ['name','personality','gender'].includes(key)));
  input.app=Object.fromEntries(Object.entries(input.app??{}).filter(([key])=>fields.includes(key)));
}

type BuildOptions = {input:number; memoryReserve?:number; chat?:ChatContext; mcp?:boolean; settings:Pick<ModelParams,'history'|'callHistory'|'maxReplies'>};
const forumHandleLimit = 30;
const forumBioLimit = 200;
const generatedPosts = z.array(z.object({
  name: z.string().max(100), handle: z.string().min(1).max(forumHandleLimit).regex(/^[A-Za-z0-9_]+$/),
  bio: z.string().max(forumBioLimit), text: z.string().min(1).max(1000),
  translation: z.string().max(1000).optional(), comments: z.array(z.string().max(500)).max(30)
})).min(1).max(20);
type Scene = {
  operations: ('text' | 'stream')[]; history: number; worldbook?: boolean;
  output?: typeof generatedPosts; context?: z.ZodType; defaultOutput?: number
};
const locale = section.max(40).optional();
const responseLanguage = z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/).optional();

const musicSongId=z.string().regex(/^\d{1,20}$/);
const musicCommentId=z.string().regex(/^[1-4]$/);
const musicOfferSchema=z.strictObject({songId:musicSongId,title:z.string().max(120),
  comments:z.array(z.strictObject({id:musicCommentId,text:z.string().min(1).max(240).refine(value=>Boolean(value.trim()))})).min(1).max(4)});
const musicShareSchema=z.discriminatedUnion('decision',[
  z.strictObject({decision:z.literal('skip'),songId:musicSongId}),
  z.strictObject({decision:z.literal('share'),songId:musicSongId,commentId:musicCommentId,
    reflection:z.string().trim().min(1).max(500)})
]);
export function parseMusicOffer(value:string|undefined){
  if(!value||value.length>3000)return;
  try{
    const offer=musicOfferSchema.safeParse(JSON.parse(value));
    if(offer.success&&new Set(offer.data.comments.map(comment=>comment.id)).size===offer.data.comments.length)return offer.data;
  }catch{}
}
export function parseMusicShare(offer:ReturnType<typeof parseMusicOffer>,value:unknown){
  if(!offer)return;
  const parsed=musicShareSchema.safeParse(value);
  if(!parsed.success||parsed.data.songId!==offer.songId)return;
  const decision=parsed.data;
  if(decision.decision==='share'&&decision.commentId&&!offer.comments.some(comment=>comment.id===decision.commentId))return;
  return decision;
}

export class LanguageScenes {
  private readonly scenes = new Map<string, Scene>(Object.entries({
    'desktop-note': {operations: ['text', 'stream'], history: 8,
      context: z.strictObject({locale, responseLanguage})},
    'desktop-note-plan': {operations:['text'],history:8,
      context:z.strictObject({localTime:z.string().regex(/^\d{2}:\d{2}$/),responseLanguage})},
    'garden-note': {operations: ['text'], history: 0, worldbook:true, context: z.strictObject({responseLanguage, gardenRecord: section})},
    'moment-reply': {operations:['text'],history:0,worldbook:true},
    'character-schedule': {operations:['text'],history:12,defaultOutput:512,
      context:z.strictObject({day:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),responseLanguage,
        localTime:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
        lastMessageAt:z.string().regex(/^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$/).optional()})},
    'character-diary': {operations:['text'],history:40,defaultOutput:768,
      context:z.strictObject({day:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),responseLanguage})},
    'moment-update': {operations:['text'],history:0,worldbook:true},
    'moment-update-with-image': {operations:['text'],history:0,worldbook:true},
    'habit-wake-up': {operations:['text'],history:8,defaultOutput:256},
    'together-invite-generate': {operations:['text'],history:12},
    'together-invite': {operations:['text'],history:12},
    'chat-image-scene': {operations:['text'],history:0,defaultOutput:512,context:z.strictObject({dialogue:section.min(1)})},
    'delivery-shops': {operations: ['text'], history: 0, defaultOutput: 3072, context: z.strictObject({theme: section, existingNames: section})},
    'phone-sync': {operations: ['text'], history: 0, defaultOutput: 4096, context: z.strictObject({phoneContext: section})},
    'shopping-recommendation': {operations: ['text'], history: 0, defaultOutput: 2048, context: z.strictObject({categories: section, conversation: section, existingNames:section.optional()})},
    'toys-chat': {operations: ['text'], history: 30, worldbook: true, context: z.strictObject({interactionPreferences: section})},
    'forum-generate': {operations: ['text', 'stream'], history: 0, output: generatedPosts,
      context: z.strictObject({locale, responseLanguage, countries: section.optional(), postCount: z.string().regex(/^(?:[1-9]|1\d|20)$/).optional(),
        replyCount: z.string().regex(/^(?:[0-9]|[12]\d|30)$/).optional(), variation: section.max(100).optional()})},
    'forum-character-post': {operations:['text'],history:0,worldbook:true,defaultOutput:512,
      context:z.strictObject({responseLanguage,variation:section.max(100),previousPost:section.optional()})},
    'forum-reply': {operations: ['text', 'stream'], history: 0, worldbook: true,
      context: z.strictObject({locale, responseLanguage, actorKind: z.enum(['character','stranger']).optional(), parent: section.optional(), post: section.optional()})},
    'book-discussion': {operations: ['text', 'stream'], history: 5, worldbook: true,
      context: z.strictObject({locale, responseLanguage, book: section.optional(), chapter: section.optional(), excerpt: section.max(2400).optional()})},
    'private-chat': {operations: ['text', 'stream'], history: 12, worldbook: true, context: z.strictObject({
      responseLanguage: z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/).optional(),
      reactions: section.max(400).optional(),
      media: z.enum(['voice','image','voice,image']).optional(),
      sharedPlayback:z.string().max(1600).refine(value=>{
        const title=z.string().max(120);
        try{return z.strictObject({current:title,next:title.optional(),previous:title.optional(),shuffle:z.boolean(),canSwitch:z.boolean()}).safeParse(JSON.parse(value)).success;}catch{return false;}
      }).optional(),
      avatarChange:z.literal('enabled').optional(),musicComments:z.string().refine(value=>Boolean(parseMusicOffer(value))).optional(),
      thought:section.max(240).optional(), perspective:section.max(240).optional(), wish:section.max(240).optional(),
      texting:z.literal('enabled').optional(), singleBubble:z.literal('enabled').optional(), splitBubbles:z.literal('enabled').optional(),habitStatus:z.string().max(256).optional(),characterActivity:z.string().max(512).refine(value=>value.trim().length>0).optional(),readingPosition:z.string().max(512).optional(),
      stickers:section.max(4000).optional(),memeSearch:z.literal('enabled').optional(), phonePreview:section.max(4000).optional()
    })},
    'voice-call-text': {operations: ['text', 'stream'], history: 8},
    'model-test': {operations: ['text', 'stream'], history: 0}
  }));

  get(name: string, operation: 'text' | 'stream'): Scene {
    const scene = this.scenes.get(name);
    if (!scene || !scene.operations.includes(operation)) return fail(422, 'scene_unsupported');
    return scene;
  }

  validateOutput(scene: Scene, text: string, app?: TextInput['app'], exactCounts=true) {
    if (!text.trim()) return fail(502, 'invalid_provider_output');
    if (!scene.output) return;
    let data: unknown;
    try { data = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')); }
    catch { return fail(502, 'invalid_structured_output'); }
    if(!exactCounts){
      const wrapped=z.object({posts:z.array(z.unknown())}).safeParse(data);
      if(wrapped.success)data=wrapped.data.posts;
      const row=z.object({name:z.string().trim().min(1),text:z.string().trim().min(1),handle:z.unknown().optional(),
        bio:z.unknown().optional(),translation:z.unknown().optional(),comments:z.unknown().optional()});
      const limit=Math.min(20,Number(app?.postCount??20));
      data=Array.isArray(data)?data.slice(0,limit).flatMap(value=>{
        const parsed=row.safeParse(value);
        if(!parsed.success)return [];
        const post=parsed.data;
        const clean=(value:unknown,length:number)=>typeof value==='string'?value.trim().slice(0,length):'';
        return [{name:clean(post.name,100),text:clean(post.text,1000),
          handle:(typeof post.handle==='string'?post.handle.replace(/[^a-zA-Z0-9_]/g,'').slice(0,forumHandleLimit):'')||'reader',
          bio:clean(post.bio,forumBioLimit),
          translation:clean(post.translation,1000),comments:Array.isArray(post.comments)
            ?post.comments.slice(0,30).map(comment=>clean(comment,500)).filter(Boolean):[]}];
      }):data;
    }
    const result = scene.output.safeParse(data);
    const postCount = app?.postCount;
    const replyCount = app?.replyCount;
    if (!result.success || (exactCounts&&((postCount !== undefined && result.data.length !== Number(postCount)) ||
        (replyCount !== undefined && result.data.reduce((sum, post) => sum + post.comments.length, 0) !== Number(replyCount))))) {
      return fail(502, 'invalid_structured_output');
    }
    return JSON.stringify(result.data);
  }
}

const estimate = (content: string) => Buffer.byteLength(content, 'utf8') + 12;
export const estimateText = estimate;

export type Selection={worldbook?:string;memory?:string;otherMemoryIncluded?:boolean;history?:string;requestedTurns?:number;includedTurns?:number;availableTurns?:number;historyReason?:string};
type MemoryContext={dialogueSources?:Map<Message,Message>;currentCount?:number;localMemoryRefs?:LocalMemoryRef[];inputLimit?:number;selection?:Selection;tokens:TokenSections;messages:Message[];dialogueStart?:number;framingEstimate?:number};
export const memoryRoom=(context:MemoryContext)=>(context.inputLimit??24000)-(context.framingEstimate??0)-Object.values(context.tokens).reduce((n,cost)=>n+cost,0);

// Old clients send a single opaque block. Never guess boundaries from user text.
function fitWorldbook(text:string,layout:TextInput['worldbookLayout'],room:number){
  const header='Worldbook entries\n';
  if(estimate(header+text)<=room)return text;
  if(!layout)return '';
  let offset=0,left=room-estimate(header);
  const blocks:string[]=[];
  for(const [titleLength,...sizes] of layout){
    if(offset){
      if(text.slice(offset,offset+2)!=='\n\n')return '';
      offset+=2;
    }
    const title=text.slice(offset,offset+titleLength);
    offset+=titleLength;
    if(!title.startsWith('【')||!title.endsWith('】'))return '';
    let block='';
    for(const size of sizes){
      const entry=text.slice(offset,offset+size);
      offset+=size;
      if(!entry.startsWith('\n')||entry.length!==size||offset<text.length&&text[offset]!=='\n')return '';
      const cost=Buffer.byteLength(entry)+(block?0:Buffer.byteLength(title)+(blocks.length?2:0));
      if(cost>left)continue;
      left-=cost;
      block=(block||title)+entry;
    }
    if(block)blocks.push(block);
  }
  return offset===text.length?blocks.join('\n\n'):'';
}

function historyWindow(history:ChatEntry[],count:number){
  const turns: ChatEntry[][] = [];
  let pending:ChatEntry[]=[],startedByUser=false,withdrawnUser=false;
  for (const message of history) {
    if(message.withdrawn){
      if(message.role==='user')withdrawnUser=true;
      pending.push({role:'user',withdrawn:true,text:'Withdrawal notice\n'+
        JSON.stringify({author:message.role==='user'?'user':'character',withdrawn:true})});
      continue;
    }
    const sameDelivery=message.deliveryId&&turns.at(-1)?.at(-1)?.deliveryId===message.deliveryId;
    if (message.role === 'assistant' && (sameDelivery||startedByUser&&!withdrawnUser)) turns.at(-1)!.push(...pending,message);
    else {
      turns.push([...pending,message]);
      startedByUser=message.role==='user'||withdrawnUser;
    }
    pending=[];
    withdrawnUser=false;
  }
  if(pending.length&&turns.length)turns.at(-1)!.push(...pending);
  const window=count?turns.slice(-count):[];
  // Keep standalone notices visible without counting them as exchanges.
  if(count&&!turns.length&&pending.length)window.push(pending);
  return {window,available:turns.length};
}

function historySelection(count:number,available:number,size:number,first:number,chat?:ChatContext):Selection{
  const result:Selection={requestedTurns:count,availableTurns:available,includedTurns:available?size-first:0};
  if(!count)return {...result,history:'disabled',historyReason:'disabled'};
  const limited=first>0||chat?.historyLimited;
  if(!available&&!chat?.historyLimited)result.history='empty';
  else if(first===size)result.history='budget';
  else result.history=limited?'partial':'included';

  if(limited)result.historyReason='budget';
  else if(available<count)result.historyReason='insufficient_history';
  else if(available>count||chat?.hasEarlierTurn)result.historyReason='turn_limit';
  else result.historyReason='none';
  return result;
}

export class ContextBuilder {
  addMidterm<T extends {text:string;author:string;createdAt:number}>(context:MemoryContext,
    ranked:Iterable<T>,companion:(hit:T)=>T|undefined,budget:number,count:number,available:number){
    const limit=Math.min(Math.floor(budget*0.4),Math.min(budget,memoryRoom(context))-(budget-available));
    const existing=context.messages.map(m=>m.content).join('\n');
    const duplicate=(row:T)=>existing.includes(row.text)||existing.includes(JSON.stringify(row.text).slice(1,-1));
    const format=(rows:T[])=>memoryPromptsV1.midterm+'\n'+JSON.stringify(rows.map(row=>({
      speaker:row.author==='user'?'user':'assistant',sentAt:new Date(row.createdAt).toISOString(),text:row.text
    })));
    for(const hit of ranked){
      if(duplicate(hit))continue;
      const selected=[hit];
      let content=format(selected);
      if(estimate(content)>limit)continue;
      const other=count>1?companion(hit):undefined;
      if(other&&other.text!==hit.text&&!duplicate(other)){
        const pair=[hit,other].sort((a,b)=>a.createdAt-b.createdAt||Number(b.author==='user')-Number(a.author==='user'));
        const both=format(pair);
        if(estimate(both)<=limit){content=both;selected.push(other);}
      }
      const tokens=estimate(content);
      context.messages.splice(context.dialogueStart??-1,0,{role:'user',content});
      context.tokens.memory+=tokens;
      return {selected,tokens};
    }
  }
  addCharacterMemories(context:MemoryContext,rows:{id:string;content:string;domain:string[];ref?:string;event?:object;source?:object;requested?:boolean}[],
    budget:number,count:number,instruction:string,omitted?:Map<string,'count'|'present'|'budget'|'duplicate'>){
    const selected:typeof rows=[];
    const existing=context.messages.map(m=>m.content).join('\n');
    const present=(text:string)=>!text.trim()||existing.includes(text)||existing.includes(JSON.stringify(text).slice(1,-1));
    const serialize=(row:typeof rows[number])=>JSON.stringify({domains:row.domain,memory:row.content,ref:row.ref,event:row.event,source:row.source});
    const header=Buffer.byteLength(instruction+'\n');
    const messages:Message[]=[];
    let remaining=Math.min(budget,memoryRoom(context));
    let tokens=0,hasSource=false,reserved:number|undefined,reservedText:string|undefined;
    for(const row of rows){
      if(selected.length>=count){
        if(!omitted)break;
        omitted.set(row.id,'count');
        continue;
      }
      if(present(row.content)||selected.some(other=>other.content===row.content)){omitted?.set(row.id,'present');continue}
      // Keep rank order, but don't spend the last slot or bytes on a reference
      // before the first eligible ordinary hit. No reserve for an empty match.
      if(row.source&&!row.requested&&reserved===undefined){
        reserved=0;
        for(const candidate of rows){
          if(candidate.source||present(candidate.content)||selected.some(other=>other.content===candidate.content))continue;
          const size=estimate(serialize(candidate));
          if((selected.length?0:header)+size<=remaining){reserved=size;reservedText=candidate.content;break}
        }
      }
      const hold=row.source&&!row.requested?reserved??0:0;
      if(hold&&selected.length+1>=count){omitted?.set(row.id,'count');continue}
      const content=serialize(row);
      const warning=row.source&&!hasSource?Buffer.byteLength(memoryPromptsV1.materials):0;
      const cost=estimate(content)+(selected.length?0:header)+warning;
      if(cost+hold>remaining){omitted?.set(row.id,'budget');continue}
      if(row.source){
        hasSource=true;
        // This representation already covers the reserved text. A different
        // ordinary match may still need a slot when the next reference arrives.
        if(row.content===reservedText){reserved=undefined;reservedText=undefined;}
      }else reserved=0;
      messages.push({role:'user',content});
      remaining-=cost;
      tokens+=cost;
      selected.push(row);
    }
    if(messages.length){
      if(omitted&&rows.some(row=>row.source)){
        const picked=new Map(selected.map(row=>[row.content,row.id]));
        for(const row of rows)if(picked.has(row.content)&&picked.get(row.content)!==row.id)omitted.set(row.id,'duplicate');
      }
      messages[0].content=instruction+(hasSource?memoryPromptsV1.materials:'')+'\n'+messages[0].content;
      context.messages.splice(-(context.currentCount??1),0,...messages);
    }
    context.tokens.memory+=tokens;
    return {selected,tokens};
  }

  build(name:string,scene:Scene,input:TextInput,params:BuildOptions){
    const {musicComments,...app}=input.app??{};
    if(name!=='private-chat'||musicComments===undefined)return {...this.buildCore(name,scene,input,params),musicIncluded:false};
    if(!parseMusicOffer(musicComments))return fail(400,'invalid_scene_context');
    const baseline=this.buildCore(name,scene,{...input,app},params);
    try{
      const candidate=this.buildCore(name,scene,input,params);
      const appIndex=candidate.messages.findIndex(message=>message.content.startsWith('Application context\n'));
      const withoutMusic=candidate.messages.slice(1).map((message,index)=>{
        const prefix='Application context\n';
        if(index+1!==appIndex)return message;
        const fields=JSON.parse(message.content.slice(prefix.length));
        delete fields.musicComments;
        return {...message,content:prefix+JSON.stringify(fields)};
      });
      if(JSON.stringify(withoutMusic)===JSON.stringify(baseline.messages.slice(1)))
        return {...candidate,musicIncluded:true};
    }catch(error){
      if(!(error instanceof ServiceError)||!['context_budget_exceeded','chat_quotes_over_budget'].includes(error.code))throw error;
    }
    return {...baseline,musicIncluded:false};
  }

  private buildCore(name:string,scene:Scene,input:TextInput,params:BuildOptions){
    if (scene.context && input.app && !scene.context.safeParse(input.app).success) return fail(400, 'invalid_scene_context');
    const tokens: TokenSections = {system: 0, persona: 0, history: 0, worldbook: 0, memory: 0, app: 0, current: 0};
    const messages: Message[] = [];
    let remaining = params.input - 4;
    const take = (section: keyof TokenSections, role: Message['role'], content: string) => {
      const cost = estimate(content);
      if (cost > remaining) return false;
      tokens[section] += cost;
      remaining -= cost;
      messages.push({role, content});
      return true;
    };

    const rules = systemPrompt(name, {hasPerspective:Boolean(input.app?.perspective?.trim()),hasWish:Boolean(input.app?.wish?.trim()),
      actorKind:input.app?.actorKind,phoneContext:input.app?.phoneContext,maxReplies: input.app?.singleBubble ? 1 : params.settings.maxReplies,
      media: Boolean(input.app?.media),habitStatus: Boolean(input.app?.habitStatus),
      toolReactions: !!params.mcp&&Boolean(input.app?.reactions), stickers:Boolean(input.app?.stickers),
      reactions: !params.mcp&&Boolean(input.app?.reactions), texting: Boolean(input.app?.texting), avatarChange:!params.mcp&&input.app?.avatarChange==='enabled', musicShare:!params.mcp&&Boolean(input.app?.musicComments), splitBubbles:input.app?.splitBubbles==='enabled'&&!input.app?.singleBubble})+
      (input.userAvatar?' The attached image is the user’s profile avatar. Use it only as visual reference for the user’s appearance.':'');
    const chat=name==='private-chat'?params.chat:undefined;
    const parts=userBubbles(input.current.text,chat?chat.currentParts:name==='private-chat'?input.current.bubbleParts:undefined);
    if (!take('system', 'system', rules) || !parts.every(text=>take('current','user',text))) {
      return fail(422, 'context_budget_exceeded');
    }
    const current=messages.splice(-parts.length);
    const appContent=input.app?'Application context\n'+JSON.stringify(input.app):undefined;
    const {characterActivity,...baseApp}=input.app??{};
    const optionalActivity=name==='private-chat'&&characterActivity!==undefined;
    const requiredApp=optionalActivity?'Application context\n'+JSON.stringify(baseApp):appContent;
    if (input.persona) {
      const personaContent='Persona\n'+JSON.stringify(input.persona);
      const forumAuthor=name==='forum-character-post';
      const selectFields=name==='shopping-recommendation'||isCharacterScene(name,input.app?.actorKind);
      const personaBudget=remaining-(selectFields&&requiredApp?estimate(requiredApp):0);
      if (estimate(personaContent)<=personaBudget) take('persona','user',personaContent);
      else if (selectFields) {
        const selected: Record<string,string> = Object.create(null);
        for (const [field,value] of Object.entries(input.persona)) {
          // Leave room for both the setting and the character's voice on very long profiles.
          const excerpt=forumAuthor&&/^(background|personality)(Excerpt)?$/.test(field)&&
            estimate(JSON.stringify(value))>8000;
          const key=excerpt&&!field.endsWith('Excerpt')?field+'Excerpt':field;
          // A code point can cost six bytes after JSON escaping. Keep each excerpt below 8 KB.
          selected[key]=excerpt?Array.from(value).slice(0,1300).join(''):value;
          if (estimate('Persona\n'+JSON.stringify(selected))>personaBudget) delete selected[key];
        }
        if (Object.keys(selected).length) take('persona','user','Persona\n'+JSON.stringify(selected));
      }
    }
    // Keep the optional activity and its instruction together, after the persona.
    let context=requiredApp;
    if(optionalActivity&&appContent){
      const cost=Buffer.byteLength(privateActivityV1);
      if(estimate(appContent)+cost<=remaining){
        context=appContent;
        messages[0].content+=privateActivityV1;
        tokens.system+=cost;
        remaining-=cost;
      }
    }
    if(context&&!take('app','user',context))return fail(422,'context_budget_exceeded');
    const selection:Selection={};
    // Keep every visible chat bubble and its reference together in the same budget.
    // Calls and notices retain their position without receiving an action target.
    const header='Message references in dialogue order, current last. Use IDs before ":". U=user, A=archived user, C=character, W=withdrawable character, null=no reference.\n';
    const refs:ChatRef[]=[],lines:string[]=[];
    const ids=new Map<string,string>();
    const register=(target:ChatRef)=>{
      const key=JSON.stringify([target.id,target.attemptId,target.archived,target.bubbleId]);
      if(!ids.has(key))ids.set(key,'m'+refs.push(target));
      return ids.get(key)!;
    };
    const registerLine=(target?:ChatRef)=>{
      if(!target)return 'null';
      const tag=target.author==='user'?(target.archived?'A':'U'):target.withdrawable?'W':'C';
      return JSON.stringify(register(target)+':'+tag);
    };
    if(chat){
      lines.push(...parts.map((text,i)=>registerLine(chat.currentIds?.[i]?
        {...chat.current,bubbleId:chat.currentIds[i],preview:text}:chat.current)).reverse());
      const baseCost=estimate(header+'['+lines.join(',')+']');
      if(baseCost<=remaining)remaining-=baseCost;
      else {refs.length=0;lines.length=0;ids.clear();}
    }
    // A quoted source can travel as dialogue or as a stand-alone original.
    // Price the shorter pointer only when its complete turn is actually included.
    const quoted:{target:ChatRef|null;content:string;pointer:string}[]=[];
    const quoteCredit=new Map<string,number>();
    let quoteCost=0;
    const quoteLabel='Quoted message (reference only)\n';
    for(const target of chat?.quotes??[]){
      const content=quoteLabel+JSON.stringify(target?
        {ref:register(target),author:target.author==='user'?'user':'character',withdrawable:target.withdrawable,text:target.preview}:
        {unavailable:true});
      if(!lines.length)return fail(422,'chat_quotes_over_budget');
      const pointer=target&&!target.bubbleId?quoteLabel+JSON.stringify({ref:register(target)}):content;
      const cost=estimate(content);
      if(target)quoteCredit.set(target.id,(quoteCredit.get(target.id)??0)+cost-estimate(pointer));
      quoted.push({target,content,pointer});
      quoteCost+=cost;
    }
    const submitted=name==='private-chat'?[...new Set(input.memories)].filter(text=>
      text!==input.current.text&&!quoted.some(q=>q.target?.preview===text)):[];
    const memories=chat?chat.localMemories?.(submitted)??[]:submitted;
    const localMemory=(values:string[])=>'Saved local memories\n'+JSON.stringify(values);
    const memoryCost=(values:string[])=>values.length?estimate(localMemory(values)):0;

    const latest = input.history.at(-1);
    const history:ChatEntry[] = chat?.history??input.history.filter(item => !(input.current.id && item.id === input.current.id) &&
      !(item === latest && !item.id && item.role === 'user' && item.text === input.current.text));
    const count = (name === 'voice-call-text' ? params.settings.callHistory : params.settings.history) ?? scene.history;
    const {window:turns,available}=historyWindow(history,chat?.summary&&count?history.length:count);
    // Expand after selecting turns so a single send stays atomic for history and budgeting.
    const window=name==='private-chat'?turns.map(turn=>turn.flatMap(m=>
      m.role==='user'&&m.bubbleParts?userBubbles(m.text,m.bubbleParts).map((text,i)=>({...m,text,...(m.ref&&m.bubbleIds?.[i]&&
        {ref:{...m.ref,bubbleId:m.bubbleIds[i],preview:text}})})):m)):turns;
    // Quotes and required fields take precedence. Protect the most recent
    // complete turn when possible, then leave the authorized recall its share.
    const latestTurn=window.at(-1)??[];
    const initialRefs=refs.length;
    // References are registered newest first. Only the accepted prefix is published.
    const appendTurnRefs=(turn:ChatEntry[])=>{
      if(!lines.length)return 0;
      let bytes=0;
      for(let i=turn.length-1;i>=0;i--){
        const line=registerLine(turn[i].ref);
        lines.push(line);
        bytes+=1+Buffer.byteLength(line);
      }
      return bytes;
    };
    const turnCost=(turn:ChatEntry[])=>turn.reduce((sum,m)=>sum+estimate(m.text),0);
    const latestRefs=appendTurnRefs(latestTurn),latestText=turnCost(latestTurn);
    let latestCost=latestRefs+latestText;
    for(const id of new Set(latestTurn.map(m=>m.ref?.id)))if(id)latestCost-=quoteCredit.get(id)??0;
    if(chat?.summary&&count){
      const summary=memoryPromptsV1.conversationSummary+chat.summary;
      if(estimate(summary)+latestCost+quoteCost<=remaining)take('history','user',summary);
    }
    if(chat?.spaceProfile){
      const profile=memoryPromptsV1.spaceProfile+chat.spaceProfile;
      if(estimate(profile)+latestCost+quoteCost<=remaining)take('memory','user',profile);
    }
    const summaryTokens=tokens.history;
    const free=remaining-quoteCost;
    const latestFits=name==='private-chat'&&latestCost<=free;
    const keepLatest=latestFits?latestCost:0;
    // A verified mark still needs its own space when its turn cannot travel.
    const net=chat&&latestCost>free?memories:memories.filter(text=>!turns.at(-1)?.some(m=>m.text===text));
    // Bound chat and recall-aware requests keep the last exchange intact.
    // Legacy unbound marked replies retain their atomic saved-memory fallback.
    const protectLatest=latestFits&&latestTurn.length&&
      (chat||params.memoryReserve!==undefined||net.length===memories.length);
    const saved:string[]=[];
    for(const text of net)if(memoryCost([...saved,text])+keepLatest<=free)saved.push(text);
    const localReserve=memoryCost(saved);
    const held=Math.min(params.memoryReserve??0,Math.max(0,free-keepLatest-localReserve));
    remaining-=held;
    if(scene.worldbook){
      const lore=name==='forum-reply'&&input.app?.actorKind!=='character'?'':input.worldbook??'';
      const fitted=lore?fitWorldbook(lore,input.worldbookLayout,free-held-keepLatest-localReserve):'';
      if(fitted)take('worldbook','user','Worldbook entries\n'+fitted);
      if(!lore&&!input.worldbookLimited)selection.worldbook='no_match';
      else if(!fitted)selection.worldbook='budget';
      else selection.worldbook=lore===fitted&&!input.worldbookLimited?'included':'partial';
    }
    // A marked reply may be expensive in JSON but free inside the latest turn.
    // Keep the net reservation when extending the suffix with older turns.
    const eligible=chat||protectLatest?saved:memories;
    const reserve=localReserve>0||memoryCost(eligible)+quoteCost<=remaining;
    let first=window.length,cost=0,unseen=eligible,unique=eligible,refCost=0,visibleRefs=initialRefs;
    let reserved=quoteCost;
    for(let index=window.length-1;index>=0;index--){
      const turn=window[index];
      cost+=turn===latestTurn?latestText:turnCost(turn);
      refCost+=turn===latestTurn?latestRefs:appendTurnRefs(turn);
      if(cost+refCost>remaining)break;
      for(const {ref} of turn)if(ref&&quoteCredit.has(ref.id)){
        quoteCost-=quoteCredit.get(ref.id)!;
        quoteCredit.delete(ref.id);
      }
      if(unseen.length)unseen=unseen.filter(text=>!turns[index].some(row=>row.text===text));
      // A longer suffix can free more space by eliminating escaped JSON text.
      if(cost+refCost+quoteCost+(reserve?memoryCost(unseen):0)>remaining)continue;
      reserved=refCost+quoteCost;
      visibleRefs=refs.length;
      first=index;
      tokens.history=cost;
      unique=unseen;
    }
    if(name==='private-chat')Object.assign(selection,historySelection(count,available,window.length,first,chat));
    if(first<window.length)tokens.history+=summaryTokens;
    remaining-=tokens.history-summaryTokens;
    if(reserved>remaining)return fail(422,'chat_quotes_over_budget');
    const localMemoryRefs:LocalMemoryRef[]=[];
    if(unique.length&&memoryCost(unique)+reserved<=remaining&&take('memory','user',localMemory(unique))){
      for(const text of unique){
        const ref=chat?.localMemoryRefs?.get(text);
        if(ref)localMemoryRefs.push(ref);
      }
    }
    if(summaryTokens&&chat?.dialogueReview){
      const review=memoryPromptsV1.dialogueReview+chat.dialogueReview;
      if(estimate(review)+reserved<=remaining)take('history','user',review);
    }
    const selected=window.slice(first).flat();
    const dialogueStart=messages.length;
    let chatRefs:Map<string,ChatRef>|undefined;
    if(chat){
      chatRefs=new Map();
      const included=new Set(selected.map(item=>item.ref?.id));
      for(const {target,content,pointer} of quoted)
        take('app','user',target&&included.has(target.id)?pointer:content);
      if(lines.length){
        remaining+=estimate(header+'['+lines.slice(0,parts.length).join(',')+']');
        const index=lines.slice(0,selected.length+parts.length).reverse();
        take('app','user',header+'['+index.join(',')+']');
        for(let i=0;i<visibleRefs;i++)chatRefs.set('m'+(i+1),refs[i]);
      }
    }
    // Match recall evidence against whole sends. Key each original by its first
    // visible bubble, keeping reference labels and partial sends out of the proof.
    const dialogue=selected.map(({role,text})=>({role,content:text}));
    const dialogueSources=new Map<Message,Message>();
    let offset=0;
    let previousDelivery:string|undefined,original:Message|undefined;
    for(const turn of turns.slice(first))for(const row of turn){
      if(original&&row.deliveryId&&previousDelivery===row.deliveryId)original.content+='\n'+row.text;
      else{
        original={role:row.role,content:row.text};
        dialogueSources.set(dialogue[offset],original);
      }
      previousDelivery=row.deliveryId;
      offset+=name==='private-chat'&&row.role==='user'&&row.bubbleParts?userBubbles(row.text,row.bubbleParts).length:1;
    }
    messages.push(...dialogue,...current);
    const recent=turns.slice(Math.max(first,turns.length-3)).flat().filter(m=>!m.withdrawn).map(m=>m.text);
    return {messages,tokens,selection,framingEstimate:4,dialogueStart,dialogueSources,recent,currentCount:current.length,...(chatRefs&&{chatRefs}),
      ...(localMemoryRefs.length&&{localMemoryRefs})};
  }
}
