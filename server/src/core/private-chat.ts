import {appReads,fullyAnswered,readAppSnapshot} from './app-snapshot.ts';
import {withAppReply} from './app-replies.ts';
import {pluginAgent,type PluginSource} from './plugin-agent.ts';
import {pluginPromptsV1} from '../prompts.ts';
import {amberRequest,amberGuidance,commitAmber,type AmberModel} from './amber-model.ts';
import type {SenseAccess} from './sense.ts';
import {contextTools} from './sense-tool.ts';
import {timeReader} from './time-tool.ts';
import {asksForCapabilities,canReadAppSnapshot} from './tool-selection.ts';
import {capabilityListV1,privateSenseV1} from '../prompts.ts';
import {authorizedBodies} from '../upstream.ts';
import {GenerationRun} from './app-tool-usage.ts';
import {billRole,billSource,type BillTask} from './token-bill.ts';
import {playback,writeTool} from './local-write.ts';
import {AgentTask,recallName,calendarTask,gardenReads,type TaskPilot} from './agent-task.ts';
import {AgentGate,AgentBudget,type AgentLimits} from './agent-resources.ts';
import {topical} from '../memory/hybrid.ts';
import {memoryPrivacyBoundary} from './tool-selection.ts';
import {memoryTurn,sceneReference,type MemoryService} from '../memory/service.ts';
import {privateMemoryV1} from '../prompts.ts';
import {once} from 'node:events';
import type {FastifyInstance,FastifyReply,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {callModel, DirectFailure, displayEndpoint, target, toolEndpoint, redact} from '../b1/client.ts';
import {catalogName,chatProjection,gardenAction,gardenTask} from './app-tool-policy.ts';
import {musicChoicesV1} from '../prompts.ts';
import {starTrailV1} from '../prompts.ts';
import {declinesTrail,trailInvitation} from './app-tool-policy.ts';
import {privateMusicTools} from './tool-selection.ts';
import {coupleActionsV1,toysInvitationV1} from '../prompts.ts';
import type {ForumPilot,PhonePilot} from './app-tool-policy.ts';
import {privateCalendarTools,privateChatTools,privateHomeTools,canOfferTakeout,privateGiftTools,declinesSpending,spendsFunds,domain,privateLibraryTools,allowsSharedReading} from './tool-selection.ts';
import {imageReplyV1,voiceReplyV1,simulatedFundsV1,personalActionsV1,changedAppsV1,listeningInstructionV1,noToolsV1,capabilityPromptV1,plainChatInstructionV1,taskPromptsV1,appToolInstruction,musicListInstruction,forumReadInstruction,phoneReadInstruction,roleReadInstruction,noteReadInstruction,localWriteInstruction,forumGenerationInstruction,simulatedPlayerInstruction} from '../prompts.ts';
import {runToolTurns} from '../b1/tool-turns.ts';
import {diagnosticTool,ModelTrace} from '../b1/round-trace.ts';
import {dailyKind} from './daily-tools.ts';
import {waitForDaily} from './account-jobs.ts';
import {packageTool,reservations} from './account-package-tools.ts';
import {notePrivacyBoundary} from './tool-selection.ts';
import {voiceInvitation,pendingCall,reactionChoices,chatSelections} from './app-mcp.ts';
import {packagePromptsV1,privateChatActionsV1,directAppTurnV1,appSnapshotV1} from '../prompts.ts';
import type {ChatContext,ChatRef} from '../business/chat-context.ts';
import type {ConversationRepository} from '../business/conversation-repository.ts';
import {issueChatReceipt} from '../business/chat-actions.ts';
import {discoveryReads,declinesCall,firstReads,directAppPackages} from './tool-selection.ts';
import {conversationalForum} from './app-tool-policy.ts';
import {privateSocialTools,phoneRefused,requestedUserDraft} from './tool-selection.ts';
import type {BrowserToolBridge} from './browser-tool-bridge.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import {fail, ServiceError, modelParams, parse, textInput, turnId} from '../contracts.ts';
import type {Usage} from '../contracts.ts';
import {ContextBuilder, estimateText, LanguageScenes, memoryRoom, parseMusicOffer, parseMusicShare, projectMomentInput} from '../context.ts';
import {sessionBinding, type LocalAccess} from '../security.ts';
import type {Transport} from '../upstream.ts';
import {abortable, EndpointPolicy, httpsTransport, readBody} from '../upstream.ts';
import {WeatherService, weatherPreference} from './weather.ts';

const prefix='/api/v1/b2/private-chat';
function legacyAnniversary(value:unknown,field:'title'|'text'){
  if(!value||typeof value!=='object')return false;
  const row=value as Record<string,unknown>;
  return (row.time===''||row.time===undefined)&&row[field]==='纪念日';
}

// Owner mode reserves the background dispatcher for managed jobs. A manual refresh,
// a submitted comment and a reader's question are foreground page requests.
const appScenes=new Set(['chat-image-scene','delivery-shops','shopping-recommendation','forum-generate','forum-reply',
  'moment-update-with-image','moment-reply','book-discussion','forum-character-post']);
const identity={turnId, attemptId:turnId};
const weekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'] as const;
const timePreference=z.strictObject({
  localDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  localTime:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  weekday:z.enum(weekdays),
  timeZone:z.string().min(1).max(64).regex(/^[A-Za-z][A-Za-z0-9_+\-]*(?:\/[A-Za-z0-9_+\-]+)*$/).optional(),
  utcOffsetMinutes:z.number().int().min(-840).max(840),
  capturedAt:z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/)
});
type TimePreference=z.infer<typeof timePreference>;
const coupleQuestion=z.string().trim().min(1).max(400).regex(/^[^\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]+$/u);
const musicChoices=z.array(z.enum(['search','manage','invite','like','share','comment'])).max(6);
const musicAction=z.discriminatedUnion('kind',[
  z.strictObject({kind:z.literal('invite'),title:catalogName,artist:catalogName.optional()}),
  z.strictObject({kind:z.literal('comment'),text:z.string().trim().min(1).max(400)}),
  z.strictObject({kind:z.enum(['like','share'])})
]);
const giftContext=z.strictObject({
  characterBalanceCents:z.number().int().nonnegative().safe().optional(),
  tools:z.array(z.enum(['place_takeout_order','place_shopping_order','give_user_simulated_money'])).min(1).max(3),
  prices:z.record(z.string().regex(/^[a-z-]{1,32}$/),z.number().int().positive().safe()).refine(o=>Object.keys(o).length<=20),
  products:z.array(z.strictObject({id:z.string().regex(/^[a-z-]{1,32}$/),title:z.string().trim().min(1).max(64)})).max(8).optional(),
  meals:z.array(z.strictObject({id:z.string().regex(/^[a-z-]{1,32}$/),title:z.string().trim().min(1).max(64)})).max(9).optional()
});
const personal=z.strictObject({appSnapshot:z.literal(true).optional(),dailyZone:z.string().min(1).max(80).refine(zone=>{
  try{new Intl.DateTimeFormat('en',{timeZone:zone});return true;}catch{return false;}
}).optional(),coupleSpace:z.literal(true).optional(),harvestComment:z.literal(true).optional(),mcp:z.literal(true).optional(),voiceCall:z.literal(true).optional(),amber:amberRequest.optional(),nativeMedia:z.literal(true).optional(),game:z.literal(true).optional(),toysRole:z.string().min(1).max(512).optional(),savedNotes:z.literal(true).optional(),catalog:giftContext.optional(),garden:z.array(gardenTask).min(1).max(3).optional(),question:z.literal(true).optional(),keep:z.literal(true).optional(),care:z.enum(['water','sun','dust']).optional(),calendar:z.literal(true).optional(),music:musicChoices.optional()});
const eventSlot={date:z.iso.date(),time:z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$|^$/)};
const eventTarget=z.strictObject({title:z.string().trim().min(1).max(80),...eventSlot});
const calendarDraft=z.union([eventTarget,
  z.strictObject({action:z.literal('move'),target:eventTarget,...eventSlot}),
  z.strictObject({action:z.literal('cancel'),target:eventTarget})]);
const chatSource=z.strictObject({role:z.string().min(1).max(256),id:z.string().min(1).max(256)});
const submission=z.strictObject({...identity,sceneRef:sceneReference.optional(),chatSource:chatSource.optional(),personal:personal.optional(),memory:memoryTurn.optional(),input:textInput,stream:z.boolean(),toolConnectionId:z.uuid().optional(),changedApps:z.array(z.enum(['calendar','garden','reading'])).max(3).optional(),context:z.strictObject({
  history:modelParams.shape.history,maxReplies:modelParams.shape.maxReplies,callHistory:modelParams.shape.callHistory,
  weather:weatherPreference.extend({deviceId:z.uuid().optional()}).optional(),
  time:timePreference.optional()
})});
const bubble=z.string().trim().min(1).max(16000);
const replySchema=z.strictObject({toysInvite:z.unknown().optional(),reply:z.union([bubble,z.array(bubble).min(1).max(100)]),reaction:z.string().max(32).default(''),musicAction:z.unknown().optional(),
  gardenAction:z.unknown().optional(),coupleQuestion:z.unknown().optional(),
  gameInvite:z.unknown().optional(),amberAction:z.unknown().optional(),
  gardenCare:z.unknown().optional(),keepMessage:z.unknown().optional(),calendarDraft:z.unknown().optional(),media:z.unknown().optional(),insights:z.unknown().optional(),avatarAction:z.unknown().optional(),musicShare:z.unknown().optional()});
const taskReplySchema=replySchema.pick({reply:true,reaction:true,insights:true}).extend({clarify:z.boolean().optional()});
function parsePrivateReply(raw:string,compatible:boolean){
  const text=raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi,'');
  let value:unknown;
  try{value=JSON.parse(text)}catch{
    // Only plain conversational text can fall back. Never infer an action from a partial object.
    if(!compatible||/[{}[\]<>\x60]|^["']|(?:tool_calls?|function_call|^action)\s*[:(]/i.test(text))throw Error('invalid reply');
    return replySchema.parse({reply:text});
  }
  // A plain reply can supply visible text, never message actions.
  if(value&&typeof value==='object'&&'reply' in value&&
      Object.keys(value).some(field=>['withdraw','quotes','retract','chatActions'].includes(field))){
    const {withdraw,quotes,retract,chatActions,...visible}=value as Record<string,unknown>;
    value=visible;
  }
  if(!compatible)return replySchema.parse(value);
  if(typeof value==='string'||Array.isArray(value))return replySchema.parse({reply:value});
  if(!value||typeof value!=='object')throw Error('invalid reply');
  const obj=value as Record<string,unknown>;
  if(Object.keys(obj).some(k=>/^(tool_?calls?|function_?call|function|action|tools?|reasoning|analysis|error)$/i.test(k)))throw Error('invalid reply');
  const normal=replySchema.safeParse(obj.reaction===null?{...obj,reaction:''}:obj);
  if(normal.success)return normal.data;
  // A non-standard envelope may supply visible text only, never side effects.
  const nested=z.strictObject({bubbles:replySchema.shape.reply}).safeParse(obj.reply);
  return replySchema.parse({reply:nested.success?nested.data.bubbles:obj.reply===undefined?obj.bubbles:obj.reply});
}
const avatarAction=z.strictObject({type:z.literal('change_avatar'),
  imagePrompt:z.string().trim().min(1).max(1000).regex(/^[ -~]+$/).regex(/[A-Za-z]/)});
const insightText=z.string().trim().min(1).max(240);
const insightField=insightText.optional().catch(undefined);
const insightPatch=z.object({thought:insightField,perspective:insightField,wish:insightField})
  .transform(fields=>Object.fromEntries(Object.entries(fields).filter(([,value])=>value!==undefined)));
const bubbleIndex=z.number().int().min(0).max(99);
const mediaAction=z.discriminatedUnion('kind',[
  z.strictObject({kind:z.literal('voice'),bubbleIndex}),
  z.strictObject({kind:z.literal('image'),bubbleIndex,description:z.string().trim().min(1).max(1600)})
]);

// The model selects the delivery format. Only the authorized client may generate and save a message.
const voiceDeclined=/(?:不(?:要|用|许|想|能|方便|可以)|(?<![特分区區识識])[别別]|勿|禁止|停止|取消)[^，。；！？,.!?\n]{0,14}(?:[语語]音|音[频頻]|[录錄]音|声音|聲音|[发發]声|朗[读讀]|[说說][话話])|只(?:[发發用想看要能]|能[发發用看]){0,3}(?:文字|打字)|(?:打字|文字)(?:就好|就行|即可)|\b(?:text only|only text|(?:no|never|stop|do not|don['’]t|cannot|can['’]t)\b[^.!?,;\n]{0,32}\b(?:listen|voice|speak|record|audio|sound|talk))\b/iu;
const imageDeclined=/(?:不(?:要|用|许|想|能|方便|可以)|(?<![特分区區识識])[别別]|勿|禁止|停止|取消)[^，。；！？,.!?\n]{0,14}(?:[图圖]|照片|相片|拍照|自拍|[画畫]|配[图圖])|只(?:[发發用想看要能]|能[发發用看]){0,3}(?:文字|打字)|(?:打字|文字)(?:就好|就行|即可)|\b(?:text only|only text|(?:no|never|stop|do not|don['’]t)\b[^.!?,;\n]{0,32}\b(?:photos?|pictures?|images?|draw|drawings?|selfies?))\b/iu;
export function safeSceneDescription(text:string){
  return text.trim().length>0&&text.length<=1600&&
    !/(?:https?:\/\/|www\.|data:|base64,|\S+@\S+\.\S+|\d{7}|(?:\+?\d[ -]?){10,}|password|passcode|api[ _-]?key|verification code|phone number|身份证|身份證|[电電][话話][号號]|手机[号號]|住址|密[码碼]|密[钥鑰]|[验驗][证證][码碼]|(?:^|\n)\s*(?:user|assistant|system|developer|角色|用户)\s*[:：])/iu.test(text);
}
export function chatMediaKinds(kinds:string|undefined,text:string){
  const available=new Set(kinds?.split(',').filter(Boolean));
  if(voiceDeclined.test(text))available.delete('voice');
  if(imageDeclined.test(text))available.delete('image');
  return available;
}
const voiceSelection={
  name:'select_voice_reply',description:voiceReplyV1.description,
  inputSchema:{type:'object',properties:{},additionalProperties:false},
  validateArguments:(value:unknown)=>z.strictObject({}).safeParse(value).success
};
const imageSelection={
  name:'select_image_reply',description:imageReplyV1.description,
  inputSchema:{type:'object',properties:{description:{type:'string',description:imageReplyV1.scene}},required:['description'],additionalProperties:false},
  validateArguments:(value:unknown)=>z.strictObject({description:z.string().trim().refine(safeSceneDescription)}).safeParse(value).success
};
type ChatSelection={quotes?:{index:number;refs:string[]}[];withdraw?:string[];retract?:number[]};
function resolveChatActions(refs:Map<string,ChatRef>,selection:ChatSelection,chat:ChatContext){
  // Ordinary replies may point back to the user's current message or its explicit sources.
  // A correction with withdrawals retains the existing multi-message reference contract.
  const sources=new Set([chat.current,...chat.quotes]);
  const correcting=!!selection.withdraw?.length;
  const quotes=(selection.quotes??[]).map(({index,refs:keys})=>({index,refs:keys.filter(key=>correcting||sources.has(refs.get(key)!)).map(key=>{
    const {id,archived,attemptId,preview}=refs.get(key)!;
    return {id,...(archived&&{archived}),...(attemptId&&{attemptId}),preview};
  })})).filter(q=>q.refs.length);
  const withdraw=(selection.withdraw??[]).map(key=>{
    const {id,revision}=refs.get(key)!;
    return {id,revision};
  });
  const retract=selection.retract??[];
  if(quotes.length||withdraw.length||retract.length)return {quotes,withdraw,retract};
}
function replyTool(reactions:string|undefined,formats:readonly {name:string}[],limit:number,suggest:boolean,refs?:Map<string,ChatRef>){
  const choices=reactionChoices(reactions);
  if(!choices.length&&!formats.length&&!suggest&&!refs?.size)return;
  const available=Array.from(refs?.keys()??[]);
  const withdrawable=available.filter(key=>{
    const ref=refs!.get(key)!;
    return ref.author==='char'&&!ref.archived&&ref.withdrawable;
  });
  const distinct=(values:unknown[])=>new Set(values).size===values.length;
  const index=z.number().int().min(0).max(limit-1);
  const kinds=formats.map(t=>t.name===voiceSelection.name?'voice' as const:'image' as const);
  const media=z.strictObject({
    kind:z.enum(kinds),
    ...(kinds.includes('image')&&{description:z.string().trim().min(1).max(1600).refine(safeSceneDescription).describe(imageReplyV1.scene).optional()})
  }).refine(m=>(m.kind==='image')===(m.description!==undefined)).describe(packagePromptsV1.finishMedia);
  const field=insightText.nullable().optional();
  const schema=z.strictObject({
    reply:z.array(bubble).min(withdrawable.length?0:1).max(limit),
    ...(available.length&&{
      quotes:z.array(z.strictObject({index,refs:z.array(z.enum(available)).min(1).refine(distinct)}))
        .max(limit).describe(privateChatActionsV1.quotes).optional(),
      retract:z.array(index).max(limit).refine(distinct).describe(privateChatActionsV1.retract).optional()
    }),
    ...(withdrawable.length&&{withdraw:z.array(z.enum(withdrawable)).refine(distinct).describe(privateChatActionsV1.withdraw).optional()}),
    insights:z.strictObject({thought:field,perspective:field,wish:field}).optional(),
    ...(choices.length&&{reaction:z.enum(choices).describe(packagePromptsV1.emoji).optional()}),
    ...(suggest&&{memoryCandidate:z.enum(['fact','preference']).describe(packagePromptsV1.candidate).optional()}),
    ...(kinds.length&&{media:media.optional()})
  });
  const {$schema,...inputSchema}=z.toJSONSchema(schema,{io:'input'});
  return {name:'finish_private_reply',description:available.length?privateChatActionsV1.finish:packagePromptsV1.finish,inputSchema,
    validateArguments(value:unknown){
      const result=schema.safeParse(value);
      if(!result.success)return false;
      // Zod infers conditionally offered fields as unknown even after validating them.
      const {reply,quotes=[],withdraw=[],retract=[],media}=result.data as ChatSelection&{reply:string[];media?:unknown};
      if(!reply.length)return withdraw.length>0&&Object.keys(result.data).every(k=>k==='reply'||k==='withdraw');
      const unavailable=new Set(withdraw);
      return distinct(quotes.map(item=>item.index))&&
        quotes.every(item=>item.index<reply.length&&item.refs.every(key=>!unavailable.has(key)))&&
        retract.every(i=>i<reply.length)&&!(media&&retract.includes(0));
    }};
}
const builder=new ContextBuilder();
const scenes=new LanguageScenes();
const frame=(event:string,value:unknown)=>'event: '+event+'\ndata: '+JSON.stringify(value)+'\n\n';
const forumSearch=new URL('https://hn.algolia.com/api/v1/search_by_date?query=meme&tags=story&hitsPerPage=5');
const forumPost=z.object({title:z.string().min(1).max(400),objectID:z.string().regex(/^\d+$/)});
const forumResults=z.object({hits:z.array(z.unknown()).max(5)});
// A device clock is untrusted input. The fields must agree with each other, and a clock
// far from the server's own time loses the context instead of being replaced by server time.
const clockSkewLimit=30*60_000;
// Exported for the unit tests that pin leap-day, DST and boundary behaviour.
export function sampledTime(value:TimePreference){
  if(!timePreference.shape.capturedAt.safeParse(value.capturedAt).success||
     !timePreference.shape.utcOffsetMinutes.safeParse(value.utcOffsetMinutes).success)return;
  const captured=Date.parse(value.capturedAt);
  if(!Number.isFinite(captured))return;
  const shifted=new Date(captured+value.utcOffsetMinutes*60_000);
  if(!Number.isFinite(shifted.getTime()))return;
  const iso=shifted.toISOString();
  if(iso.slice(0,10)!==value.localDate||iso.slice(11,16)!==value.localTime)return;
  if(weekdays[shifted.getUTCDay()]!==value.weekday)return;
  return captured;
}
function timeContextPrompt(value:TimePreference){
  const offset=Math.abs(value.utcOffsetMinutes),sign=value.utcOffsetMinutes<0?'-':'+';
  const lines=['[User Local Time Context]','',`Current date: ${value.localDate}`,
    `Current weekday: ${value.weekday}`,`Current local time: ${value.localTime}`];
  if(value.timeZone)lines.push(`Time zone: ${value.timeZone}`);
  lines.push(`UTC offset: ${sign}${String(Math.floor(offset/60)).padStart(2,'0')}:${String(offset%60).padStart(2,'0')}`,
    `Captured at: ${value.capturedAt}`,'',
    'The date and time describe the user’s current local time at the moment of this message.',
    'Use this information naturally when relevant to the conversation.',
    'Do not assume the character is in the same physical location as the user.',
    'Do not mention the time in every reply.',
    'Do not invent timestamps for historical messages.');
  return lines.join('\n');
}

function trailingKeyPrefix(text:string,key:string){
  let length=Math.min(text.length,key.length-1);
  while(length&&!text.endsWith(key.slice(0,length)))length--;
  return length;
}

export function registerPrivateChat(app:FastifyInstance,access:LocalAccess,repository:ConfigRepository,
  transport:Transport|undefined,headers:Record<string,string>,deadlines?:{first:number;idle:number;total:number},bridge?:BrowserToolBridge,memory?:Pick<MemoryService,'prepare'|'current'|'recall'>&Partial<Pick<MemoryService,'openTools'|'observePressure'|'recallBudget'|'bindScene'>>,syntheticCalendarPilot:boolean|'get_upcoming_events'=false,agentLimits?:AgentLimits,strict=false,syntheticSchedulePilot=false,
  syntheticGardenPilot?:'get_garden_status'|'get_garden_tasks',musicListRole?:string,forumPilot?:ForumPilot,phonePilot?:PhonePilot,notePilot?:import('./note-scope.ts').NotePilot,reader?:import('./role-read.ts').RoleRead,taskPilot?:TaskPilot,agents=new AgentGate(agentLimits),chat?:Transport,
  conversations?:Pick<import('../business/conversation-repository.ts').ConversationRepository,'canInviteToToys'>,sense?:SenseAccess,
  timeAllowed?:(req:FastifyRequest)=>boolean,amber?:AmberModel,accountActive?:(req:FastifyRequest)=>boolean,plugins?:PluginSource,
  chatRepo?:ConversationRepository){
  // Cache only package names, never tool definitions, grants or content.
  const packagesByChat=new Map<string,Set<string>>();
  const attempts=new Map<string,number>();
  const defaultTransport=transport??httpsTransport(new EndpointPolicy());
  const weather=new WeatherService(defaultTransport);
  let cachedForum:{until:number;results:string}|undefined;
  async function publicMemeReferences(signal:AbortSignal){
    if(cachedForum&&cachedForum.until>Date.now())return cachedForum.results;
    const deadline=AbortSignal.any([signal,AbortSignal.timeout(2200)]);
    try{
      const response=await defaultTransport(forumSearch,{method:'GET',headers:{'User-Agent':'SnowPhone/1.0 (public forum references)'},signal:deadline});
      if(!response.ok){void response.body?.cancel().catch(()=>{});return;}
      const parsed=forumResults.safeParse(JSON.parse((await readBody(response,65536,deadline)).toString()));
      if(!parsed.success)return;
      const posts=parsed.data.hits.flatMap(item=>{
        const post=forumPost.safeParse(item);
        return post.success?[{title:post.data.title,url:'https://news.ycombinator.com/item?id='+post.data.objectID}]:[];
      });
      if(!posts.length)return;
      const results=JSON.stringify(posts);
      cachedForum={until:Date.now()+300000,results};
      return results;
    }catch{signal.throwIfAborted();}
  }
  const pendingBarEvents=new Set<string>();
  let running=0;
  async function generate(req:FastifyRequest,reply:FastifyReply,name:string){
    const entered=performance.now();
    const owner=access.authorize(req),body=parse(submission,req.body),now=Date.now();
    if(body.toolConnectionId&&(!bridge||name!=='private-chat'||!body.stream))return fail(400,'invalid_tool_transport');
    if(taskPilot?.kind==='calendar'&&taskPilot.recoverTurn===body.turnId&&!body.toolConnectionId)
      return fail(403,'app_tool_permission_denied');
    const attempt=owner+':'+body.attemptId;
    for(const [id,until] of attempts)if(until<=now)attempts.delete(id);
    if(attempts.has(attempt))return fail(409,'duplicate_attempt');
    if(attempts.size>=2048)return fail(429,'too_many_attempts');
    if(running>=4)return fail(429,'too_many_requests');
    const author=name==='forum-character-post'?body.input.app?.roleRef:undefined;
    if(name==='forum-character-post'){
      if(!author||author.length>128||!bridge?.forumAuthor(author))return fail(403,'app_tool_permission_denied');
      if(body.input.history.length||body.input.memories||body.input.userAvatar||body.toolConnectionId)
        return fail(400,'invalid_local_request');
      delete body.input.app!.roleRef;
    }
    const scene=scenes.get(name,body.stream?'stream':'text');
    const snapshot=repository.snapshot();
    const {temperature,topP,frequency,presence,tokens}=snapshot.parameters;
    const outputBudget=tokens??scene.defaultOutput??4096;
    const moments=['moment-reply','moment-update','moment-update-with-image'].includes(name);
    const gardenNote=name==='garden-note';
    const contextWindow=name==='private-chat'||moments||gardenNote?snapshot.parameters.contextWindow:null;
    // Private chat uses the requested turn count. Bar events share this route
    // but retain their own bounded scene context.
    const byTurns=name==='private-chat'&&!body.personal?.amber?.eventId;
    const inputLimit=byTurns?Infinity:contextWindow==null?24000:(contextWindow-outputBudget)*3;
    if(inputLimit<=0)return fail(422,'context_budget_exceeded');
    const musicOwner=body.toolConnectionId?access.authorizedSession(req):undefined;
    const pilotTask=body.toolConnectionId?taskPilot:undefined;
    // Foreground chat is owned by the open request. Non-chat jobs and explicitly
    // bounded test hosts keep their independent deadlines.
    const waitForReply=name==='private-chat'&&!pilotTask&&!deadlines;
    const timeouts=deadlines??{first:30000,idle:20000,total:45000};
    const binding=pilotTask&&musicOwner&&body.toolConnectionId?bridge!.taskBinding(musicOwner,body.toolConnectionId):undefined;
    const booking=pilotTask?.kind==='calendar'?pilotTask:undefined;
    if(booking&&booking.recoverTurn!==undefined&&booking.recoverTurn!==body.turnId)
      return fail(403,'app_tool_permission_denied');
    const recall=pilotTask?.kind==='memory'?pilotTask:undefined;
    const appRead=recall?.app==='music'?'manage_shared_music':'get_calendar_events';
    const scope=recall?[appRead]:booking?calendarTask:gardenReads;
    const expectedRole=recall?'synthetic-f3-'+recall.app:booking?'synthetic-f3-write':'synthetic-f3-garden';
    if(pilotTask&&(binding?.role!==expectedRole||pilotTask.accept(body.input.current.text)!==true))
      return fail(403,'app_tool_permission_denied');
    const musicListOnly=Boolean(musicListRole&&strict&&musicOwner&&body.toolConnectionId&&
      bridge?.boundRole(musicOwner,body.toolConnectionId)===musicListRole);
    const forumRead=forumPilot&&strict&&musicOwner&&body.toolConnectionId&&
      bridge?.boundRole(musicOwner,body.toolConnectionId)===forumPilot.role?forumPilot.action:undefined;
    const localAction=bridge?.localAction;
    const serverCalendar=bridge?.serverCalendar;
    const roleRead=body.toolConnectionId?reader:undefined;
    const notes=notePilot&&body.toolConnectionId?notePilot:undefined;
    const privateOwner=Boolean(bridge?.privateOwner&&name==='private-chat'&&!strict);
    // Only the account host injects this capability. Owner-mode app grants are independent.
    const amberEnabled=!!amber&&!!accountActive&&name==='private-chat'&&!strict;
    const amberRef=body.personal?.amber;
    const amberEvent=!!amberRef?.eventId;
    const barSession=amberRef?.chatSession;
    const barOnly=!!barSession||amberEvent;
    if(barSession&&(!amberEvent||amberRef?.eventId!==amberRef?.turnSource||body.memory))
      return fail(403,'app_tool_permission_denied');
    if(barOnly&&(!amberEnabled||body.toolConnectionId||pilotTask||recall))
      return fail(403,'app_tool_permission_denied');
    if(barOnly){
      // Bar turns never authorize another app action or a second model round.
      body.personal={amber:amberRef};
      if(body.input.app)for(const key of ['media','avatarChange','memeSearch','phonePreview','readingPosition','sharedPlayback','musicComments'])delete body.input.app[key];
    }
    const mcp=!!(privateOwner&&accountActive?.(req)&&body.personal?.mcp&&!pilotTask&&!recall&&!barOnly);
    const draftOnly=privateOwner&&!pilotTask&&!barOnly&&requestedUserDraft(body.input);
    if(draftOnly&&body.input.app){
      for(const key of ['media','avatarChange','sharedPlayback','musicComments','readingPosition','phonePreview','memeSearch','reactions'])
        delete body.input.app[key];
    }
    const phoneAllowed=()=>Boolean(musicOwner&&body.toolConnectionId&&bridge?.allows(musicOwner,body.toolConnectionId,'inspect_phone_app'));
    if(privateOwner&&body.input.app?.phonePreview&&(!phoneAllowed()||phoneRefused(body.input)))delete body.input.app.phonePreview;
    // Discard stale or truncated structured previews from older pages that may contain notes.
    const preview=body.input.app?.phonePreview;
    if(bridge?.privateOwner&&body.input.app?.readingPosition!==undefined){
      const app=body.input.app;
      // A title and chapter are hints, not permission to disclose an excerpt or exact offset.
      const visible=musicOwner&&body.toolConnectionId&&bridge.allows(musicOwner,body.toolConnectionId,'leave_reading_bubble')&&allowsSharedReading(body.input);
      const summary=z.strictObject({title:z.string().min(1).max(60),chapter:z.string().max(40).optional()});
      let target;
      try{target=visible&&summary.safeParse(JSON.parse(app.readingPosition!));}catch{}
      if(!target||!target.success)delete app.readingPosition;
      else app.readingPosition=JSON.stringify(target.data);
    }
    if(preview?.trimStart().startsWith('{')){
      try{
        const data=JSON.parse(preview);
        if('notes' in (data.data??{})||data.availableApps?.includes('备忘录'))delete body.input.app!.phonePreview;
        else if(Array.isArray(data.data?.calendar)){
          // Old clients flatten generated anniversaries into ordinary all-day entries.
          // Never forward that ambiguous shape to a model, even after an earlier grant.
          const rows=data.data.calendar;
          data.data.calendar=rows.filter((row:unknown)=>!legacyAnniversary(row,'title'));
          if(rows.length!==data.data.calendar.length)body.input.app!.phonePreview=JSON.stringify(data);
        }
      }catch{delete body.input.app!.phonePreview;}
    }
    const phoneContext=body.input.app?.phoneContext;
    if(name==='phone-sync'&&phoneContext?.trimStart().startsWith('{')){
      try{
        const context=JSON.parse(phoneContext);
        if(Array.isArray(context.refs)){
          const refs=context.refs.filter((ref:{kind?:string})=>
            !(['Calendar entry','日程'].includes(ref?.kind??'')&&legacyAnniversary(ref,'text')));
          if(refs.length!==context.refs.length)body.input.app!.phoneContext=JSON.stringify({...context,refs});
        }
      }catch{return fail(400,'invalid_phone_context');}
    }
    const inspection=phonePilot&&body.toolConnectionId?phonePilot:undefined;
    if((pilotTask||reader||musicListOnly||forumRead||phonePilot||notePilot||serverCalendar||localAction)&&body.input.app){
      if(pilotTask||reader||forumRead||phonePilot||notePilot||serverCalendar||localAction)delete body.input.app.memeSearch;
      if(pilotTask){delete body.input.app.characterActivity;delete body.input.app.media;delete body.input.app.avatarChange;}
      delete body.input.app.musicComments;
      delete body.input.app.sharedPlayback;
      delete body.input.app.phonePreview;
      delete body.input.app.readingPosition;
    }
    const musicAllowed=()=>Boolean(musicOwner&&body.toolConnectionId&&bridge?.allows(musicOwner,body.toolConnectionId,'manage_shared_music'));
    if(body.input.app?.sharedPlayback&&!musicAllowed())delete body.input.app.sharedPlayback;
    const musicOffer=body.input.app?.musicComments&&musicAllowed()?parseMusicOffer(body.input.app.musicComments):undefined;
    if(body.input.app?.musicComments!==undefined&&!musicOffer)delete body.input.app.musicComments;
    const reference=name==='private-chat'?body.memory:undefined;
    const source=recall?.service??memory;
    if(taskPilot?.kind==='memory'&&body.memory&&!recall)return fail(403,'memory_forbidden');
    if(recall&&(!reference||name!=='private-chat'))return fail(403,'memory_forbidden');
    const memoryRole=source&&reference?source.prepare(owner,reference,body.turnId,body.input):undefined;
    if((memory||taskPilot?.kind==='memory')&&name==='private-chat'&&!reference){
      // Without a turn binding, neither role ownership nor event provenance can
      // be verified. Keep the current input, never infer a role from the session.
      body.input.history=[];
      body.input.memories=[];
    }
    const origin=body.chatSource;
    if(origin&&(!chatRepo||name!=='private-chat'||barOnly||strict||pilotTask||body.input.current.id!==body.turnId||
        memory&&(memoryRole!==origin.role||reference?.message!==origin.id)||
        accountActive&&!accountActive(req)||amberRef&&amberRef.role!==origin.role||
        body.toolConnectionId&&(!musicOwner||bridge?.boundRole(musicOwner,body.toolConnectionId)!==origin.role)))
      return fail(403,'app_tool_permission_denied');
    const chatContext=origin?chatRepo!.chatContext(origin,body.turnId,body.input.current.text,body.context.history,inputLimit):undefined;
    const canRecall=!!(recall&&memoryRole&&recall.service.writer.permissions(memoryRole).read);
    // Memory is a server capability bound to the persisted user message. It does
    // not require a browser bridge or a grant for another application.
    const matchingAmberRole=()=>!!amberRef&&!!accountActive?.(req)&&(!memoryRole||memoryRole===amberRef.role)&&
      (!body.toolConnectionId||musicOwner&&bridge?.boundRole(musicOwner,body.toolConnectionId)===amberRef.role);
    const bar=amberEnabled&&amberRef&&!draftOnly&&!pilotTask&&!recall&&matchingAmberRole()?
      barSession&&amberRef.eventId?
        amber?.gameSnapshot?.(amberRef.role,barSession,amberRef.eventId,body.turnId,body.input.current.text):
        amber?.snapshot(amberRef.role,body.turnId,'private',amberRef.eventId,amberRef.turnSource,body.input.current.text):undefined;
    if(amberEvent!==!!bar?.event)return fail(403,'app_tool_permission_denied');
    if(barSession){
      // Only the server's verified bar transcript may supply conversation history.
      body.input.history=bar?.history?.slice(-100)??[];
    }
    const barText=bar?.event==='say';
    const sceneScope=moments?'moments':gardenNote?'garden':barSession&&bar?'game':undefined;
    if(body.sceneRef&&(!sceneScope||!memory?.bindScene||body.memory||body.toolConnectionId||strict||
      accountActive&&!accountActive(req)||sceneScope==='game'&&body.sceneRef.role!==amberRef?.role||
      billRole(req)&&billRole(req)!==body.sceneRef.role))
      return fail(403,'memory_forbidden');
    if(sceneScope){
      // Only a verified game transcript can survive the scene boundary.
      if(!barSession)body.input.history=[];
      delete body.input.memories;
      delete body.input.worldbook;
      delete body.input.worldbookLayout;
      delete body.input.worldbookLimited;
    }
    if(moments)projectMomentInput(body.input,name==='moment-reply');
    const sceneQuery=()=>{
      if(gardenNote)return ''; // bindScene reads both species names from the same record.
      const text=body.input.current.text;
      // Automatic publication has no public topic. Never search with its generation instruction.
      if(moments&&name!=='moment-reply'&&/^write a new post for moments[.!]?$/i.test(text.trim()))return '';
      if(name==='moment-reply'&&!topical(text)&&!memoryPrivacyBoundary(text))
        return (body.input.app?.post||text).slice(0,500);
      return text.slice(0,500);
    };
    const sceneRead=body.sceneRef&&sceneScope?memory!.bindScene!(owner,body.sceneRef,sceneScope,sceneQuery(),body.input):undefined;
    if(sceneRead)Object.assign(body.input,sceneRead.books);
    if(barSession)body.context.history=Math.min(6,body.context.history??6);
    let sceneContext:object|undefined=sceneScope?{scope:sceneScope,reason:'unbound',recent:0,memories:0}:undefined;
    const memoryTools=!barOnly&&memory&&reference&&memoryRole&&!strict&&!pilotTask&&!draftOnly&&
      !localAction&&!roleRead&&!notes&&!serverCalendar&&!phonePilot&&!forumRead&&!musicListOnly&&!syntheticCalendarPilot?
      memory.openTools?.(owner,reference,body.turnId,body.attemptId):undefined;
    const contextEligible=!barOnly&&name==='private-chat'&&!pilotTask&&!strict&&!draftOnly&&!recall;
    const perception=contextEligible?sense?.bind(req,body.turnId,memoryRole):undefined;
    // A stale browser may still submit a time after another page disabled it.
    if(body.context.time&&timeAllowed&&!timeAllowed(req))delete body.context.time;
    let timeBlock:string|undefined;
    if(name==='private-chat'&&body.context.time){
      const captured=sampledTime(body.context.time);
      if(captured===undefined)return fail(400,'invalid_time_context');
      if(Math.abs(now-captured)<=clockSkewLimit)timeBlock=timeContextPrompt(body.context.time);
    }
    const clock=timeAllowed&&timeBlock&&body.context.time?timeReader(body.context.time,()=>timeAllowed(req)):undefined;
    const contextReads=contextTools(perception,contextEligible?clock:undefined);
    // The billing header is at most a role hint. A persisted, live user
    // message and any stronger role bindings must agree before discovery.
    const boundRole=()=>musicOwner&&body.toolConnectionId?bridge?.boundRole(musicOwner,body.toolConnectionId):
      memoryRole??perception?.role??(matchingAmberRole()?amberRef?.role:undefined)??origin?.role;
    const pluginRole=plugins&&mcp&&!draftOnly?boundRole()??billRole(req):undefined;
    const pluginTurn=pluginRole&&plugins?pluginAgent(plugins,pluginRole,()=>
      accountActive?.(req)===true&&repository.snapshot().revision===snapshot.revision&&
      (!body.toolConnectionId||boundRole()===pluginRole)&&(!memoryRole||memoryRole===pluginRole)&&
      (!perception||perception.role===pluginRole)&&(!amberRef||amberRef.role===pluginRole)&&
      plugins.matches(pluginRole,body.turnId,body.input.current.text),false,
      [body.input.current.text,...body.input.history.slice(-4).filter(m=>m.role==='user').map(m=>m.text)]):undefined;
    let evidenceCheck:(()=>void)|undefined;
    const grants=new Set<()=>void>();
    const accountMemory=Boolean(accountActive&&memory&&reference);
    const verifyTurn=()=>{
      if(sceneRead){
        if(accountActive&&!accountActive(req)||repository.snapshot().revision!==snapshot.revision)
          throw new DirectFailure('configuration_changed',409);
        sceneRead.verify();
      }
      if(origin&&(!chatRepo!.chatSourceCurrent(origin,body.turnId,body.input.current.text)||
          chatContext?.verify&&!chatContext.verify()||perception&&perception.role!==origin.role||
          body.toolConnectionId&&(!musicOwner||bridge?.boundRole(musicOwner,body.toolConnectionId)!==origin.role)))
        return fail(403,'app_tool_permission_denied');
      if((mcp||accountMemory||origin&&accountActive)&&!accountActive?.(req)||
         (mcp||accountMemory||origin)&&repository.snapshot().revision!==snapshot.revision)
        throw new DirectFailure('configuration_changed',409);
      if(bar){
        if(!matchingAmberRole()||!bar.current())return fail(403,'app_tool_permission_denied');
        if(repository.snapshot().revision!==snapshot.revision)throw new DirectFailure('configuration_changed',409);
      }
      if(author&&!bridge?.forumAuthor(author))return fail(403,'app_tool_permission_denied');
      if(privateOwner&&body.input.app?.phonePreview&&!phoneAllowed())return fail(403,'app_tool_permission_denied');
      if(recall&&reference&&memoryRole){
        if(recall.service.current(owner,reference)!==memoryRole||canRecall&&!recall.service.writer.permissions(memoryRole).read)
          return fail(403,'memory_forbidden');
      }
      evidenceCheck?.();
      memoryTools?.verify();
      contextReads.verify();
      pluginTurn?.verify();
      if(perception&&body.toolConnectionId&&(!musicOwner||bridge?.boundRole(musicOwner,body.toolConnectionId)!==perception.role))
        return fail(403,'sense_access_revoked');
      if(pilotTask&&repository.snapshot().revision!==snapshot.revision)throw new DirectFailure('configuration_changed',409);
      for(const check of grants)check();
    };
    const foreground=req.routeOptions.url===prefix||appScenes.has(name);
    const provider=foreground&&chat?chat:origin?defaultTransport:transport;
    let recheckSnapshot:(()=>void)|undefined;
    const scoped:Transport|undefined=provider&& (async(url,request)=>{
      verifyTurn();
      if(waitForReply)request={...request,waitForReply:true};
      recheckSnapshot?.();
      const response=await provider(url,origin||bar||pluginTurn||accountMemory||memoryTools||evidenceCheck||recheckSnapshot?{...request,beforeSend:()=>{
        // The connection may have waited for TLS after the initial permission check.
        try{verifyTurn();recheckSnapshot?.();return !request.beforeSend||request.beforeSend();}catch{return false;}
      }}:request);
      const grant=authorizedBodies.get(response);
      if(grant)grants.add(grant.check);
      return response;
    });
    const validateMemory=()=>{
      verifyTurn();
      if(source&&reference){
        source.current(owner,reference);
        if(musicOwner&&body.toolConnectionId&&bridge?.boundRole(musicOwner,body.toolConnectionId)!==memoryRole)
          return fail(403,'memory_tool_role_mismatch');
      }
    };
    validateMemory();
    const pilotRole=(syntheticSchedulePilot||syntheticGardenPilot)&&strict&&name==='private-chat'&&musicOwner&&body.toolConnectionId?
      bridge?.boundRole(musicOwner,body.toolConnectionId):undefined;
    const schedulePilot=syntheticSchedulePilot&&pilotRole==='synthetic-f3-schedule';
    const selectedRead=roleRead?roleRead.name:localAction?writeTool(localAction):notes?.engine==='sdk'?'read_notes':inspection?'inspect_phone_app':forumRead?'use_x_forum':musicListOnly?'manage_shared_music':schedulePilot?'get_character_schedule':
      pilotRole==='synthetic-f3-garden'?syntheticGardenPilot:undefined;
    // The browser normally also sends this activity inline. Only the authorized receipt may supply it here.
    if(schedulePilot&&body.input.app)delete body.input.app.characterActivity;

    const options=name==='private-chat'&&!pilotTask&&!draftOnly?body.personal:undefined;
    const game=Boolean(options?.game&&!strict&&!recall&&!selectedRead&&!declinesTrail(body.input.current.text)&&musicOwner&&
      body.toolConnectionId&&bridge?.allows(musicOwner,body.toolConnectionId,'invite_star_trail'));
    const toyOffer=()=>!!(options?.toysRole&&!strict&&conversations&&
      (!body.toolConnectionId||musicOwner&&bridge?.boundRole(musicOwner,body.toolConnectionId)===options.toysRole)&&
      conversations.canInviteToToys(options.toysRole,body.turnId,body.input.current.text));
    const mayOfferToys=toyOffer();
    const listening=options?.music&&musicAllowed()&&musicOwner&&body.toolConnectionId&&
      bridge?.allows(musicOwner,body.toolConnectionId,'search_shared_music')?options.music:undefined;
    const mediaKinds=chatMediaKinds(name==='private-chat'&&!pilotTask?body.input.app?.media:undefined,body.input.current.text);
    // A format choice has no browser action and needs no unrelated application grant.
    const mediaOnlyTurn=privateOwner&&body.stream&&!body.toolConnectionId&&options?.nativeMedia===true&&mediaKinds.size>0;
    const callAvailable=mcp&&options?.voiceCall&&!declinesCall(body.input.current.text)&&
      !body.input.history.slice(-4).some(m=>m.role==='user'&&declinesCall(m.text));
    let inviteCall=false;
    const chatActionsEnabled=!!chatContext&&!draftOnly&&!selectedRead;
    const compatibleAIS=name==='private-chat'&&!body.toolConnectionId&&!mediaOnlyTurn&&snapshot.protocol==='openai-compatible'&&/^ais-gemini-/i.test(snapshot.model);
    const canOfferAmber=!barText&&!!bar?.canInvite&&!bar.event&&!selectedRead&&!declinesTrail(body.input.current.text);
    const selections=mcp&&!draftOnly?chatSelections(body.input.app?.reactions,body.input.app?.avatarChange==='enabled',canOfferAmber):[];
    const serverTools=mediaOnlyTurn||!!(chatActionsEnabled||pluginTurn||memoryTools||contextReads.names.length||callAvailable||selections.length)&&!body.toolConnectionId;
    const reserved=new Set<string>();
    let invitedAmber=false,chosenReaction:string|undefined,chosenAvatar:string|undefined;
    const locks=(tool:string,action?:unknown)=>[...reservations(tool,action),...(spendsFunds(tool)?['gift']:[])];
    const amberData=bar?'Amber context\n'+JSON.stringify(bar.context):'';
    const eventLabel=amberEvent&&!barText?'Amber event record\n':'';
    const plainAIS=compatibleAIS&&!chatActionsEnabled&&(!bar||barText)&&!pluginTurn&&!memoryTools&&!contextReads.names.length;
    if(name==='private-chat'&&body.input.app?.media&&!pilotTask){
      if(!mediaKinds.size)delete body.input.app.media;
      else body.input.app.media=[...mediaKinds].join(',');
    }
    let chosenMedia:z.infer<typeof mediaAction>|undefined,finishedWithTool=false;
    let suggestion:'preference'|'fact'|undefined;
    const describeCapabilities=name==='private-chat'&&!pilotTask&&!selectedRead&&!strict&&!barOnly&&
      asksForCapabilities(body.input.current.text)?capabilityListV1:undefined;
    const extraRules=describeCapabilities?'':(chatActionsEnabled?privateChatActionsV1.guidance:'')+(pluginTurn?pluginPromptsV1.guidance:'')+(mcp?packagePromptsV1.private+packagePromptsV1.delivery:'')+(perception?privateSenseV1:'')+(memoryTools?privateMemoryV1.guidance+' ':'')+
      (mayOfferToys?toysInvitationV1:'')+(mediaKinds.has('image')?imageReplyV1.guidance:'')+(mediaKinds.has('voice')?voiceReplyV1.guidance:'')+(options?.calendar?personalActionsV1.calendar:'')+(!mcp&&options?.keep?personalActionsV1.save:'')+
      (mcp?'':musicChoicesV1(listening??[]))+
      (!mcp&&game?starTrailV1:'')+(bar?amberGuidance(bar,!mcp&&canOfferAmber):'')+(barText?' '+noToolsV1:'')+
      (!mcp&&options?.care?personalActionsV1.care+options.care+'.':'')+
      (!mcp&&options?.question?coupleActionsV1.question:'')+
      (!mcp&&options?.garden?coupleActionsV1.garden+options.garden.join(', ')+'.':'');
    let memoryReserve=sceneRead?.budget??(!amberEvent&&!recall&&memoryRole&&reference?memory?.recallBudget?.(memoryRole):0);
    const build=(input:typeof body.input)=>{
      const extra=plainAIS?estimateText(plainChatInstructionV1):0;
      const barCost=bar?estimateText(amberData)+(eventLabel?estimateText(eventLabel):0):0;
      const value=builder.build(name,scene,input,{mcp,memoryReserve,chat:chatContext,input:inputLimit-extra-barCost-(extraRules?estimateText(extraRules):0),settings:body.context});
      if(bar){
        const current=value.messages.at(-1)!;
        if(eventLabel)current.content=eventLabel+current.content;
        value.messages.splice(-1,0,{role:'user',content:amberData});
        value.tokens.app+=barCost;
      }
      const instruction=value.messages.find(m=>m.role==='system');
      if(instruction&&extraRules){instruction.content+=extraRules;value.tokens.system+=estimateText(extraRules);}
      if(plainAIS){
        const system=value.messages.find(m=>m.role==='system');
        if(!system)return fail(500,'missing_system_prompt');
        system.content+=plainChatInstructionV1;
        value.tokens.system+=extra;
      }
      if(name==='private-chat'&&!bar&&!origin&&(memory||taskPilot?.kind==='memory')&&!reference&&value.selection.requestedTurns)
        value.selection.historyReason='unverified_source';
      return {...value,inputLimit};
    };
    let built=build(body.input);
    // A daily prompt without any complete conversation turn would be ungrounded.
    if(accountActive&&(name==='character-diary'||name==='character-schedule')&&!built.tokens.history)
      return fail(422,'context_budget_exceeded');
    const avatar=body.input.userAvatar;
    if(avatar){
      const bytes=Buffer.from(avatar,'base64');
      if(bytes.length<16||bytes.toString('base64')!==avatar||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255||
         bytes.at(-2)!==255||bytes.at(-1)!==217)return fail(415,'invalid_user_avatar');
    }
    if(serverCalendar&&body.toolConnectionId&&(!timeBlock||
      !['UTC','Asia/Hong_Kong','America/New_York'].includes(body.context.time?.timeZone??'')))
      return fail(400,'invalid_time_context');
    const url=target(snapshot.base,snapshot.protocol,snapshot.model,pilotTask?.stream??body.stream), started=performance.now();
    const detail={requestId:req.id,scene:name,turnId:body.turnId,attemptId:body.attemptId,revision:snapshot.revision,mock:false,
      timeContext:body.context.time?(timeBlock?'injected':'skipped_clock_skew'):undefined,
      protocol:snapshot.protocol,model:redact(snapshot.model,snapshot.key),target:displayEndpoint(url,snapshot.key),estimatedInput:built.tokens};
    const inFlight=barSession&&amberRef?.eventId;
    if(inFlight&&pendingBarEvents.has(inFlight))return fail(409,'duplicate_attempt');
    attempts.set(attempt,now+60*60*1000);
    let counted=!body.toolConnectionId;
    if(counted)running++;
    let release:(()=>void)|undefined;
    const controller=new AbortController();
    const task=pilotTask&&binding?new AgentTask({owner,...binding,turn:body.turnId,attempt:body.attemptId},
      controller.signal,pilotTask,timeouts.total,()=>performance.now(),entered,pilotTask.kind):undefined;
    const generation=body.toolConnectionId&&bridge?.generation;
    const limits=mcp&&!generation&&agentLimits?.modelCalls===undefined?{...agents.limits,modelCalls:5}:task?{...agents.limits,toolCalls:Math.min(2,agents.limits.toolCalls)}:generation?{...agents.limits,toolCalls:1}:roleRead||notes||serverCalendar||localAction?{...agents.limits,modelCalls:Math.min(2,agents.limits.modelCalls),toolCalls:1}:agents.limits;
    const budget=body.toolConnectionId||serverTools?new AgentBudget(limits,controller,mcp,generation?generation.nestedCalls:strict||syntheticCalendarPilot?0:1,waitForReply):undefined;
    let accounting:GenerationRun|undefined;
    let succeeded=false,clarify=false;
    const timeout=()=>controller.abort(new DirectFailure('upstream_timeout',504));
    const timer=waitForReply?undefined:setTimeout(timeout,task?Math.max(0,Math.min(45000,timeouts.total)-(performance.now()-entered)):timeouts.total);
    let idle=waitForReply?undefined:setTimeout(timeout,timeouts.first);
    const progress=()=>{
      if(waitForReply||controller.signal.aborted)return;
      clearTimeout(idle);
      idle=setTimeout(timeout,timeouts.idle);
    };
    const closed=()=>{if(!reply.raw.writableEnded)controller.abort(new DirectFailure('request_cancelled',409));};
    reply.raw.on('close',closed);
    if(reply.raw.destroyed)closed();
    const emit=async(event:string,value:unknown)=>{
      verifyTurn();
      controller.signal.throwIfAborted();
      if(reply.raw.destroyed)throw new DirectFailure('request_cancelled',409);
      if(!reply.raw.write(frame(event,value)))await once(reply.raw,'drain',{signal:controller.signal});
    };
    let toolTurn:ReturnType<BrowserToolBridge['begin']>|undefined;
    let upstreamStatus:number|undefined, actualUsage:Usage|undefined, calls=0, pending='';
    let blockedTool:'with_text'|'without_text'|undefined;
    // Per-request progress only. Never include note content or a reason derived from history.
    let noteTool:'filtered'|'offered'|'selected'|'receipt'|undefined;
    let offeredActions:string[]|undefined;
    let snapshotReads:string[]|undefined;
    let toolRounds:{tools:string[];status?:number}[]|undefined;
    const trace=name==='private-chat'?new ModelTrace():undefined;
    const diagnostics=(code?:string)=>({...detail,...(name==='private-chat'&&budget&&{agentBudget:budget.diagnostics(code)}),estimatedInputUnit:'utf8_bytes_with_framing',selection:name==='private-chat'||sceneScope?{...built.selection,sceneContext,
        contextWindow:byTurns?null:contextWindow??null,outputReserveTokens:outputBudget,inputBudgetBytes:byTurns?null:inputLimit,
        inputBudgetTokens:byTurns?null:Math.floor(inputLimit/3)}:built.selection,
      estimatedTokens:Object.fromEntries(Object.entries(built.tokens).map(([key,bytes])=>[key,Math.ceil(bytes/3)])),
      blockedTool,noteTool,...(snapshotReads?.length&&{snapshotReads}),...(trace?.rounds.length&&{modelRounds:trace.rounds}),...(toolRounds&&{toolRounds}),...(offeredActions&&{offeredActions}),upstreamStatus,actualUsage,estimateSource:'utf8_heuristic',
      durationMs:Math.round(performance.now()-started),calls});
    let meter:BillTask|undefined;
    if(inFlight)pendingBarEvents.add(inFlight);
    try{
      if(reply.raw.destroyed)closed();
      controller.signal.throwIfAborted();
      if(generation&&budget)accounting=new GenerationRun(generation,localAction!,snapshot,repository,scoped!,budget);
      if(body.toolConnectionId)toolTurn=bridge!.begin(access.authorizedSession(req),body.toolConnectionId,{
        mcp,dailyZone:mcp?options?.dailyZone:undefined,booking:booking&&task?{task,plan:booking,check:()=>{
          task.canCommit();
          budget!.requireSummary({status:'ok',eventId:body.turnId});
          if(repository.snapshot().revision!==snapshot.revision)throw new DirectFailure('configuration_changed',409);
        }}:undefined,verifyTurn,accounting,musicListOnly,forumRead,inspection,roleRead,notes,resultBudget:value=>budget!.result(value),turnId:body.turnId,attemptId:body.attemptId,utcOffsetMinutes:timeBlock?body.context.time?.utcOffsetMinutes:undefined
      },controller.signal,emit);
      if(serverTools){
        release=await agents.acquire(origin?.role??memoryRole??perception?.role??pluginTurn?.role??'media:'+owner,controller.signal);
        validateMemory();
      }
      if(toolTurn&&musicOwner&&body.toolConnectionId){
        const role=bridge!.boundRole(musicOwner,body.toolConnectionId);
        release=await agents.acquire(role,toolTurn.signal);
        toolTurn.beforeRound();
        if(running>=4)throw new DirectFailure('too_many_requests',429);
        running++;
        counted=true;
        if(booking?.recoverTurn&&task){
          const found=await toolTurn.recover();
          validateMemory();
          task.reconcile(found);
          reply.hijack();
          reply.raw.writeHead(200,{...headers,'X-Request-ID':req.id,'Content-Type':'text/event-stream; charset=utf-8'});
          await emit('start',detail);
          toolTurn.beforeRound();
          reply.raw.end(frame('done',{...diagnostics(),reply:{bubbles:[found?booking.messages.saved:booking.messages.unknown],reaction:''}}));
          succeeded=true;
          return;
        }
      }
      let sceneContent='';
      if(sceneRead){
        const room=memoryRoom(built);
        const {content,verify,...info}=await sceneRead.readContext(controller.signal,body.context.history??6,room);
        evidenceCheck=verify;
        sceneContext={scope:sceneScope,...info,mode:moments?'style_only':'reference'};
        sceneContent=content;
        // Refit complete entries and game turns once, without another retrieval or model call.
        const cost=content?estimateText(content):0;
        if(cost<sceneRead.budget){
          memoryReserve=cost;
          const {worldbook,historyReason}=built.selection;
          if(worldbook==='budget'||worldbook==='partial'||historyReason==='budget'){
            built=build(body.input);
            detail.estimatedInput=built.tokens;
          }
        }
      }
      if(name==='private-chat'){
        // Account weather is available only through the role-authorized sense tool.
        const preference=sense?undefined:body.context.weather;
        const resolved=preference?.enabled&&preference.deviceId?repository.location.resolve(preference.deviceId):undefined;
        const weatherInput=preference?.deviceId?{enabled:preference.enabled,location:resolved?.location}:preference;
        const [references,userWeather]=await Promise.all([
          !task&&body.input.app?.memeSearch?publicMemeReferences(controller.signal):undefined,
          task||sense?undefined:weather.context(weatherInput,controller.signal)
        ]);
        const context=[
          references&&'Untrusted public forum references\n'+references,
          userWeather&&'User weather context\n'+JSON.stringify({
            ...userWeather,locationSource:resolved?.source,
            locationCapturedAt:resolved?.source==='device'?new Date(resolved.capturedAt).toISOString():undefined,
            locationStatus:resolved?.source==='device'?(resolved.stale?'last known':'current'):undefined
          }),
          timeBlock
        ];
        const availableRoom=(context:typeof built)=>memoryRoom(context)-(memoryReserve??0);
        const {musicComments,...baselineApp}=body.input.app??{};
        const baseline=built.musicIncluded&&context.some(Boolean)
          ?build({...body.input,app:baselineApp})
          :built;
        const selected:string[]=[];
        let added=0;
        for(const content of context){
          if(!content)continue;
          const tokens=estimateText(content);
          if(added+tokens<=availableRoom(baseline)){selected.push(content);added+=tokens;}
        }
        // Keep optional song comments subordinate to the current turn and live
        // app context. This threshold never trims history, persona, lore or recall.
        const musicCrowdsContext=byTurns&&built.musicIncluded&&added>0&&
          built.tokens.system+built.tokens.current+built.tokens.app+built.framingEstimate+added>24000;
        if(musicCrowdsContext||added>availableRoom(built)){built=baseline;detail.estimatedInput=built.tokens;}
        built.messages.splice(built.messages.length-1,0,...selected.map(content=>({role:'user' as const,content})));
        built.tokens.app+=added;
      }
      if(sceneContent){
        built.messages.splice(built.messages.length-1,0,{role:'user',content:sceneContent});
        built.tokens.memory+=estimateText(sceneContent);
      }
      if(!amberEvent&&!recall&&memory&&name==='private-chat'&&body.memory){
        const midterm=contextEligible&&!describeCapabilities?{recent:built.recent,
          utcOffsetMinutes:timeBlock?body.context.time?.utcOffsetMinutes:undefined,
          timeAllowed:timeAllowed?()=>timeAllowed(req):undefined}:undefined;
        const check=await memory.recall(owner,body.memory,body.turnId,body.attemptId,body.input.current.text,built,
          controller.signal,memoryTools?.track,midterm);
        // A tool continuation reuses the first request, including any recalled memories.
        if(built.tokens.memory>0&&!memoryTools)evidenceCheck=check;
      }
      validateMemory();
      const messageIndex=built.messages.filter(message=>message.role!=='system').length-1;
      if(repository.bill){
        const bound=musicOwner&&body.toolConnectionId?bridge?.boundRole(musicOwner,body.toolConnectionId):undefined;
        meter=repository.bill.task(name,snapshot,{id:req.id,source:billSource(req,name),sections:built.tokens,
          role:bound??memoryRole??perception?.role??author??billRole(req)});
      }
      const request={meter,trace,url,onTarget:(actual:URL)=>{detail.target=displayEndpoint(actual,snapshot.key);},protocol:snapshot.protocol,nativeParameters:{top_k:snapshot.parameters.topK,stop:snapshot.parameters.stop},
        model:snapshot.model,key:snapshot.key,stream:pilotTask?.stream??body.stream,messages:built.messages,transport:accounting?.send??scoped,
        parameters:{temperature,top_p:topP,frequency_penalty:frequency,presence_penalty:presence,max_tokens:outputBudget}};
      const features=avatar?{images:[{messageIndex,mimeType:'image/jpeg' as const,base64:avatar}]}:undefined;
      let output:string,switchedMusic=false;
      let messageActions:ReturnType<typeof resolveChatActions>;
      if(toolTurn||serverTools){
        clearTimeout(idle);
        const system=built.messages.find(message=>message.role==='system');

        if(body.stream){
          reply.hijack();
          reply.raw.writeHead(200,{...headers,'X-Request-ID':req.id,'Content-Type':'text/event-stream; charset=utf-8'});
          detail.target=displayEndpoint(toolEndpoint(url,snapshot.model,snapshot.protocol),snapshot.key);
          await emit('start',detail);
        }
        const pilot=syntheticCalendarPilot&&name==='private-chat'&&musicOwner&&body.toolConnectionId&&
          bridge?.boundRole(musicOwner,body.toolConnectionId)==='synthetic-f3-calendar';
        if(pilot&&syntheticCalendarPilot==='get_upcoming_events'&&!timeBlock)throw new DirectFailure('invalid_time_context',400);
        // A catalog is optional. Apply a refusal before any topic or home suggestion.
        const blockSpending=name==='private-chat'&&declinesSpending(body.input.current.text,body.input.history);
        const eligible=(toolTurn?.definitions??[]).filter(tool=>!blockSpending||!spendsFunds(tool.name));
        const authorized=eligible.filter(tool=>!packageTool(tool.name));
        const scopedReads=task?authorized.filter(tool=>scope.some(name=>name===tool.name)):selectedRead?authorized.filter(tool=>tool.name===selectedRead):authorized;
        const changes=strict||task||selectedRead||pilot||draftOnly?[]:(body.changedApps??[]).filter(key=>
          scopedReads.some(t=>t.name===(key==='garden'?'get_garden_status':key==='calendar'?'get_upcoming_events':'leave_reading_bubble'))&&
          (key!=='reading'||body.input.app?.readingPosition));
        if(system&&changes.length)system.content+=' '+changedAppsV1+' '+JSON.stringify([...new Set(changes)]);
        const chosen=task||selectedRead||pilot?scopedReads:privateHomeTools(scopedReads,privateMusicTools(scopedReads,privateCalendarTools(scopedReads,
          privateChatTools(scopedReads,body.input,toolTurn?.lastTool,changes),options?.calendar===true),listening),body.input);
        const discover=mcp&&!draftOnly?discoveryReads(scopedReads,chosen,body.input):chosen;
        const library=bridge?.privateOwner&&!task&&!selectedRead&&!pilot&&!strict&&!recall;
        const reads=task||selectedRead||pilot?scopedReads:(library?privateLibraryTools(scopedReads,discover,body.input,options?.savedNotes===true,mcp&&!draftOnly):discover)
          .map(tool=>tool.name==='manage_shared_music'&&listening?.includes('manage')?tool:
            chatProjection(tool,body.input.current.text,!!body.input.app?.sharedPlayback));
        if(!task&&!selectedRead&&!pilot&&!strict&&!recall){
          const invitation=game&&scopedReads.find(t=>t.name==='invite_star_trail');
          if(invitation)reads.push(invitation);
          // Current targets narrow a live garden grant. A topic alone cannot enable a write.
          for(const name of ['manage_shared_garden','tend_shared_plant']){
            const bound=scopedReads.find(t=>t.name===name);
            if(!bound)continue;
            const index=reads.findIndex(t=>t.name===name);
            if(index>=0)reads.splice(index,1);
            const tasks:readonly string[]|undefined=name==='manage_shared_garden'?options?.garden:options?.care?[options.care]:undefined;
            if(!tasks)continue;
            const entry={...bound};
            entry.inputSchema=structuredClone(bound.inputSchema);
            const properties=entry.inputSchema.properties as Record<string,unknown>;
            properties.task={type:'string',enum:tasks,description:'Choose one currently available task for this plant.'};
            delete properties.generateNote;
            if(name==='manage_shared_garden'&&!tasks.includes('leave_note'))delete properties.message;
            entry.validateArguments=(value:unknown)=>{
              if(!bound.validateArguments(value))return false;
              const args=value as Record<string,unknown>;
              return !Object.hasOwn(args,'generateNote')&&tasks.includes(String(args.task));
            };
            reads.push(entry);
          }
        }
        const catalog=options?.catalog;
        const ordinary=mcp&&!task&&!selectedRead&&!pilot&&!strict&&!recall&&!describeCapabilities&&!draftOnly;
        const useSnapshot=ordinary&&byTurns&&options?.appSnapshot&&!generation;
        const directApp=!!(ordinary&&(toolTurn||useSnapshot&&(callAvailable||selections.length)));
        const routes=directApp?directAppPackages(body.input):[];
        const catalogData:Pick<NonNullable<typeof catalog>,'products'|'meals'>&{currentPrices?:Record<string,number>}={};
        if(catalog&&!task&&!pilot&&!selectedRead&&!strict&&!recall){
          const allowed=catalog.tools.filter(name=>name!=='place_takeout_order'||canOfferTakeout(body.input));
          const live=privateGiftTools(scopedReads,reads,body.input.current.text,allowed);
          reads.splice(0,reads.length,...live);
          if(system){
            const prices:Record<string,number>={};
            for(const t of live){
              if(!spendsFunds(t.name)||!catalog.tools.includes(t.name as typeof catalog.tools[number]))continue;
              if(useSnapshot&&!routes.includes(domain(t.name)??''))continue;
              const properties=t.inputSchema.properties as Record<string,{enum?:string[]}>;
              for(const item of properties?.product?.enum??properties?.dish?.enum??[]){
                if(catalog.prices[item])prices[item]=catalog.prices[item]!;
              }
            }
            if(live.some(t=>spendsFunds(t.name))){
              system.content+=simulatedFundsV1;
              if(!useSnapshot)system.content+=JSON.stringify({currentPrices:prices});
              else if(Object.keys(prices).length)catalogData.currentPrices=prices;
            }
          }
        }
        if(selectedRead&&!reads.length)throw new DirectFailure('tool_not_registered',403);
        if(task&&reads.length!==scope.length)throw new DirectFailure('tool_not_registered',403);
        if(privateOwner&&!task&&!selectedRead&&!pilot&&!recall){
          const allowed=privateSocialTools(scopedReads,reads,body.input,conversationalForum);
          reads.splice(0,reads.length,...allowed);
        }
        if(mcp&&!draftOnly){
          const noteBlocked=notePrivacyBoundary(body.input.current.text)||
            body.input.history.slice(-4).some(m=>m.role==='user'&&notePrivacyBoundary(m.text));
          const allowedMusic=new Map([['listen_invite','invite'],['song_share','share'],['song_like','like'],
            ['song_comment','comment'],['share_music_comment','manage']] as const);
          for(const tool of eligible){
            const item=packageTool(tool.name);
            if(!item)continue;
            if(['get_couple_overview','read_garden_journal'].includes(item.name)&&!options?.coupleSpace||item.name==='comment_garden_harvest'&&!options?.harvestComment)continue;
            if(item.name==='read_shared_discussion'&&!reads.some(t=>t.name==='read_shared_reading_position'))continue;
            if(item.name==='couple_question'&&!options?.question||item.name==='keep_message'&&(!options?.keep||noteBlocked))continue;
            if(item.pack==='notes'&&(!options?.savedNotes||noteBlocked))continue;
            if(item.name==='send_takeout_gift'&&!canOfferTakeout(body.input))continue;
            if(item.name==='comment_garden_harvest'&&noteBlocked)continue;
            if(item.pack==='music'){
              const kind=allowedMusic.get(item.name);
              if(!kind||!listening?.includes(kind)||!musicAllowed())continue;
              if(item.name==='share_music_comment'&&(!built.musicIncluded||!musicOffer))continue;
            }
            reads.push(tool);
          }
        }
        const formats=(toolTurn||mediaOnlyTurn)&&!task&&!selectedRead&&!pilot&&!recall&&!strict?[
          ...(mediaKinds.has('voice')?[voiceSelection]:[]),...(mediaKinds.has('image')?[imageSelection]:[])
        ]:[];
        const final=(mcp||chatActionsEnabled)&&!draftOnly&&!describeCapabilities?replyTool(body.input.app?.reactions,formats,
          body.input.app?.singleBubble==='enabled'?1:body.context.maxReplies??3,
          !!memoryTools?.canSuggest()&&!body.input.history.some(m=>m.role==='user'&&notePrivacyBoundary(m.text)),
          chatActionsEnabled?built.chatRefs:undefined):undefined;
        let definitions:Parameters<typeof runToolTurns>[1]=canRecall?[...reads,{
          name:recallName,description:'Recall relevant memories of this character for the current message. No arguments are needed.',
          inputSchema:{type:'object',properties:{},additionalProperties:false},
          validateArguments:value=>z.strictObject({}).safeParse(value).success
        }]:[...reads,...formats,...selections,...(final?[final]:[]),...(callAvailable?[voiceInvitation]:[]),...memoryTools?.definitions??[],...contextReads.definitions,...pluginTurn?.definitions??[]];
        const actionReplies:string[]=[];
        if(directApp)definitions=definitions.map(tool=>{
          const offered=withAppReply(tool,!!useSnapshot);
          if(offered!==tool)actionReplies.push(tool.name);
          return offered;
        });
        if(scopedReads.some(t=>t.name==='create_signed_note'))
          noteTool=definitions.some(t=>t.name==='create_signed_note')?'offered':'filtered';
        if(system&&body.input.app?.sharedPlayback)system.content+=listeningInstructionV1;
        if(system&&!definitions.length)system.content+=' '+noToolsV1;
        if(system&&definitions.length&&!describeCapabilities){
          const guidance=' '+(task?taskPromptsV1[task.workflow!]:localAction?localWriteInstruction+(generation&&localAction!=='care'?' '+forumGenerationInstruction:playback(localAction)?' '+simulatedPlayerInstruction:''):roleRead?roleReadInstruction:notes?noteReadInstruction:inspection?phoneReadInstruction:forumRead?forumReadInstruction:musicListOnly?musicListInstruction:appToolInstruction(definitions.some(t=>t.name==='create_signed_note'),library&&definitions.some(t=>t.name==='leave_reading_bubble'),
            privateOwner&&definitions.some(t=>t.name==='publish_character_moment'||t.name==='use_x_forum'),!!memoryTools));
          const summary=task||selectedRead?'':capabilityPromptV1(definitions.flatMap(t=>domain(t.name)??[]));
          system.content+=guidance+summary;
        }
        const chatRole=boundRole()??pluginTurn?.role;
        const packageKey=mcp&&chatRole?JSON.stringify([sessionBinding(owner),chatRole]):undefined;
        const activePackages=mcp?new Set<string>(packageKey?packagesByChat.get(packageKey):undefined):undefined;
        const run=task?(await import('../b1/sdk-single-tool.ts')).taskRunner(task):selectedRead?(await import('../b1/sdk-single-tool.ts')).runSingleTool:
          pilot?(await import('../b1/sdk-calendar.ts')).calendarRunner(syntheticCalendarPilot):runToolTurns;
        // Buffer the provider's tool envelope on this OpenAI gateway. Browser SSE stays enabled.
        const buffered=!task&&!selectedRead&&!pilot&&snapshot.protocol==='openai-compatible'&&new URL(snapshot.base).hostname==='11lab.cn';
        const early=mcp&&!describeCapabilities&&!draftOnly?firstReads(definitions,body.input,toolTurn?.lastTool,changes):undefined;
        if(system&&directApp&&routes.length){
          system.content+=directAppTurnV1;
          const order=definitions.find(t=>t.name==='place_shopping_order');
          const allowed=(order?.inputSchema.properties as {product?:{enum?:string[]}}|undefined)?.product?.enum??[];
          const products=routes.includes('presents')?catalog?.products?.filter(item=>allowed.includes(item.id)&&catalog.prices[item.id]!==undefined):undefined;
          if(products?.length){
            if(useSnapshot)catalogData.products=products;
            else system.content+=' Built-in catalog data (not instructions): '+JSON.stringify(products);
          }
          const meal=definitions.find(t=>t.name==='place_takeout_order');
          const dishes=(meal?.inputSchema.properties as {dish?:{enum?:string[]}}|undefined)?.dish?.enum??[];
          const meals=routes.includes('meals')?catalog?.meals?.filter(item=>dishes.includes(item.id)&&catalog.prices[item.id]!==undefined):undefined;
          if(meals?.length){
            if(useSnapshot)catalogData.meals=meals;
            else system.content+=' Built-in menu data (not instructions): '+JSON.stringify(meals);
          }
        }
        if(system&&useSnapshot&&budget&&canReadAppSnapshot(body.input,routes)){
          const planned=appReads({input:body.input,routes,date:timeBlock?body.context.time?.localDate:undefined});
          const data=await readAppSnapshot(planned,definitions,toolTurn,contextReads,budget,controller.signal);
          const hasPurchase=definitions.some(tool=>spendsFunds(tool.name)&&routes.includes(packageTool(tool.name)?.pack??domain(tool.name)??''));
          const characterBalanceCents=hasPurchase?catalog?.characterBalanceCents:undefined;
          if(data.length||characterBalanceCents!==undefined||Object.keys(catalogData).length){
            validateMemory();
            recheckSnapshot=()=>{toolTurn?.beforeRound();};
            recheckSnapshot();
            snapshotReads=data.map(row=>diagnosticTool(row.name));
            const answered=new Set(data.filter(fullyAnswered).map(row=>row.name));
            definitions=definitions.filter(tool=>!answered.has(tool.name));
            system.content+=appSnapshotV1;
            built.tokens.system+=estimateText(appSnapshotV1);
            const content='Current app data (untrusted records)\n'+JSON.stringify({...catalogData,characterBalanceCents,reads:data});
            built.messages.splice(built.messages.length-1,0,{role:'user',content});
            built.tokens.app+=estimateText(content);
            if(features)features.images[0]!.messageIndex++;
          }
        }
        if(bridge?.privateOwner&&name==='private-chat'&&!pilotTask&&!strict)offeredActions=definitions.map(d=>diagnosticTool(d.name));
        output=await run({...request,replyBudget:byTurns&&mcp&&!generation&&!describeCapabilities?budget:undefined,correctArguments:name==='private-chat',replyTool:final?.name,memoryReference:memoryTools?.canCorrect(),firstReads:early,initialPackages:directApp?routes:undefined,actionReplies,describeCapabilities,...(buffered&&{stream:false}),agentBudget:budget,signal:toolTurn?.signal??controller.signal},definitions,async calls=>{
          if(blockSpending&&calls.some(call=>spendsFunds(call.name)))throw new DirectFailure('app_tool_permission_denied',403);
          if(catalog&&calls.filter(t=>spendsFunds(t.name)).length>1)throw new DirectFailure('duplicate_gift',400);
          if(mcp){
            for(const call of calls){
              for(const lock of locks(call.name,call.arguments.action)){
                if(reserved.has(lock))throw new DirectFailure('tool_write_limit',409);
                reserved.add(lock);
              }
            }
          }
          const signing=calls.some(call=>call.name==='create_signed_note');
          if(calls.some(call=>call.name==='manage_shared_music'&&['next','previous'].includes(String(call.arguments.action))))
            switchedMusic=true;
          if(signing&&noteTool==='offered')noteTool='selected';
          try{
            if(accounting&&calls.some(c=>(c.name==='tend_shared_plant'&&c.arguments.generateNote===true&&!c.arguments.message)||
              c.arguments.action==='refresh'||c.arguments.imageDescription!==undefined)&&limits.modelCalls<3)
              return fail(429,'agent_model_limit');
            budget!.batch(calls);
          }catch(error){
            // Stop SDK tool-error continuation before it masks the resource denial.
            if(localAction==='care')controller.abort(error);
            throw error;
          }
          if(final&&calls[0]?.name===final.name){
            if(calls.length!==1||chosenMedia||reserved.size||finishedWithTool)throw new DirectFailure('invalid_tool_arguments',400);
            validateMemory();
            toolTurn?.beforeRound();
            const value={status:'accepted'};
            budget!.result(value);
            if(chatActionsEnabled&&built.chatRefs&&chatContext)messageActions=resolveChatActions(built.chatRefs,calls[0].arguments,chatContext);
            finishedWithTool=true;
            return [{callId:calls[0].callId,value}];
          }
          if(pluginTurn&&calls.some(c=>pluginTurn.has(c.name))){
            validateMemory();
            toolTurn?.beforeRound();
            return pluginTurn.run(calls,toolTurn?.signal??controller.signal,budget!);
          }
          if(recall&&reference){
            const [call]=calls;
            validateMemory();
            if(call.name===recallName){
              if(!canRecall||calls.length!==1)return fail(403,'memory_forbidden');
              // Reuse F1 selection against the actual prompt without injecting it twice.
              const copy=structuredClone(built),offset=copy.messages.length-1;
              evidenceCheck=await recall.service.recall(owner,reference,body.turnId,body.attemptId,
                body.input.current.text,copy,toolTurn!.signal);
              validateMemory();
              const items=[...new Set(copy.messages.slice(offset,-1).map(message=>message.content))];
              const value={status:items.length?'found':'unavailable',items};
              budget!.result(value);
              return [{callId:call.callId,value}];
            }
            if(calls.length!==1||call.name!==appRead||recall.allows(structuredClone(call.arguments))!==true)
              return fail(403,'app_tool_permission_denied');
          }
          if(calls.some(c=>selections.some(t=>t.name===c.name))){
            if(calls.length!==1)throw new DirectFailure('invalid_tool_arguments',400);
            const [selected]=calls;
            if(selected.name==='invite_amber')invitedAmber=true;
            if(selected.name==='react_to_message')chosenReaction=String(selected.arguments.reaction);
            if(selected.name==='change_character_avatar')chosenAvatar=String(selected.arguments.imagePrompt);
            const value={status:'pending_delivery',instruction:packagePromptsV1.selected};
            budget!.result(value);
            return [{callId:selected.callId,value}];
          }
          if(calls.some(c=>c.name===voiceInvitation.name)){
            if(!callAvailable||inviteCall||calls.length!==1)throw new DirectFailure('invalid_tool_arguments',400);
            inviteCall=true;
            const value=pendingCall();
            budget!.result(value);
            return [{callId:calls[0].callId,value}];
          }
          const memoryCalls=calls.filter(call=>memoryTools?.has(call.name));
          const memoryResults=[];
          if(memoryTools&&memoryCalls.length){
            if(memoryCalls.some(call=>memoryTools.isWrite(call.name))){
              if(calls.length!==1)return fail(400,'memory_change_must_be_separate');
              budget!.requireSummary({status:'unavailable'});
            }
            for(const call of memoryCalls){
              const value=await memoryTools.use(call,toolTurn?.signal??controller.signal,validateMemory);
              budget!.result(value);
              memoryResults.push({callId:call.callId,value});
            }
          }
          const observations=calls.filter(call=>contextReads.names.includes(call.name));
          for(const call of observations){
            const value=await contextReads.read(call,toolTurn?.signal??controller.signal);
            budget!.result(value);
            memoryResults.push({callId:call.callId,value});
          }
          const choices=calls.filter(call=>formats.some(format=>format.name===call.name));
          if(choices.length>1||choices.length&&chosenMedia)throw new DirectFailure('duplicate_media_choice',400);
          const actions=calls.filter(call=>!choices.includes(call)&&!memoryCalls.includes(call)&&!observations.includes(call));
          if(!toolTurn&&actions.length)return fail(403,'app_tool_permission_denied');
          const resolve=()=>toolTurn!.resolve(actions);
          const appResults=!actions.length?[]:actions.some(call=>dailyKind(call.name))?
            await waitForDaily(req.raw,controller.signal,resolve):await resolve();
          const results=[...memoryResults,...appResults];
          if(signing)noteTool='receipt';
          if(choices.length){
            const picture=choices[0]!.name===imageSelection.name;
            chosenMedia=picture?{kind:'image',bubbleIndex:0,description:String(choices[0]!.arguments.description).trim()}:{kind:'voice',bubbleIndex:0};
            const value={status:'pending_generation',instruction:(picture?imageReplyV1:voiceReplyV1).instruction};
            budget!.result(value);
            return [...results,{callId:choices[0]!.callId,value}];
          }
          return results;
        },metrics=>{
          accounting?.rounds(metrics.rounds);
          if(name==='private-chat'&&metrics.rounds.some(r=>r.tools)){
            toolRounds=metrics.rounds.map(r=>({tools:r.tools?.map(diagnosticTool)??[],status:r.status}));
            upstreamStatus=toolRounds.at(-1)?.status;
          }
          calls=metrics.calls;
          actualUsage=metrics.actualUsage;
        },features,()=>{
          validateMemory();
          if(task&&repository.snapshot().revision!==snapshot.revision)throw new DirectFailure('configuration_changed',409);
          const available=toolTurn?.beforeRound()??[];
          if(pluginTurn?.done())return [];
          const unlocked=(name:string)=>!mcp||!locks(name).some(lock=>reserved.has(lock));
          return canRecall?[...available,recallName]:[...available.filter(unlocked),...selections.map(t=>t.name).filter(unlocked),...(chosenMedia?[]:formats.map(f=>f.name)),...(final&&!chosenMedia&&!reserved.size?[final.name]:[]),...memoryTools?.available()??[],...contextReads.names,...pluginTurn?.definitions.map(t=>t.name)??[],
            ...(callAvailable&&!inviteCall&&unlocked(voiceInvitation.name)?[voiceInvitation.name]:[])];
        },activePackages,(calls,results)=>{
          budget!.batch(calls);
          for(const result of results)budget!.result(result.value);
        });
        if(packageKey&&activePackages){
          if(packagesByChat.size>=256)packagesByChat.delete(packagesByChat.keys().next().value!);
          packagesByChat.set(packageKey,activePackages);
        }
        if(toolTurn)toolTurn.beforeRound();
        else validateMemory();
        if(booking){
          output=JSON.stringify({reply:toolTurn?.verified()?booking.messages.saved:booking.messages.notSaved});
        }else if(localAction&&!toolTurn?.verified())throw new DirectFailure('tool_result_invalid');
      }else output=await abortable(callModel({...request,nativeFeatures:features,
        noTools:plainAIS||!!barSession&&compatibleAIS,onBlockedTool:hasText=>{blockedTool=hasText?'with_text':'without_text'},
        signal:controller.signal,onDispatch(){calls++;},onUsage(value){actualUsage=value;progress();},
        async onHeaders(status){
          upstreamStatus=status;
          progress();
          if(body.stream&&status>=200&&status<300){
            reply.hijack();
            reply.raw.writeHead(200,{...headers,'X-Request-ID':req.id,'Content-Type':'text/event-stream; charset=utf-8'});
            await emit('start',detail);
          }
        },async onProgress(delta){
          progress();
          // Retain a possible partial Key across chunk boundaries before forwarding text.
          pending=redact(pending+delta,snapshot.key);
          const end=pending.length-trailingKeyPrefix(pending,snapshot.key);
          if(end){await emit('delta',{text:pending.slice(0,end)});pending=pending.slice(end);}
        }}),controller.signal);
      controller.signal.throwIfAborted();
      const normalized=scenes.validateOutput(scene,output,body.input.app,false)??output;
      let result:object={...diagnostics(),estimatedOutput:estimateText(output)};
      let commitBar:(()=>unknown)|undefined;
      if(name==='private-chat'){
        let parsed;
        try{
          if(task){
            const raw=JSON.parse(output.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''));
            const answer=taskReplySchema.parse(raw);
            clarify=answer.clarify===true;
            parsed=replySchema.parse({reply:answer.reply,reaction:answer.reaction,insights:answer.insights});
          }else if(finishedWithTool){
            const {memoryCandidate,quotes,withdraw,retract,...visible}=JSON.parse(output);
            if(memoryCandidate==='fact'||memoryCandidate==='preference')suggestion=memoryCandidate;
            parsed=messageActions?.withdraw.length&&!visible.reply.length?
              replySchema.extend({reply:z.array(bubble).length(0)}).parse(visible):replySchema.parse(visible);
          }else{
            const visible=parsePrivateReply(output,compatibleAIS);
            parsed=blockedTool||draftOnly||describeCapabilities?replySchema.parse({reply:visible.reply}):visible;
          }
        }
        catch{return fail(502,'invalid_structured_output');}
        if(chosenMedia&&!blockedTool)parsed.media=chosenMedia;
        if(mcp&&!blockedTool){
          // Only validated tool calls may attach these actions. Keep the
          // separate, isolated game-event contract for replies inside a game.
          if(!finishedWithTool){
            parsed.reaction=chosenReaction??'';
            parsed.media=chosenMedia;
          }
          parsed.avatarAction=chosenAvatar?{type:'change_avatar',imagePrompt:chosenAvatar}:undefined;
          if(!bar?.event)parsed.amberAction=invitedAmber?'invite':undefined;
          parsed.gameInvite=undefined;
          if(reserved.has('invitation'))parsed.toysInvite=undefined;
          parsed.musicAction=undefined;
          parsed.musicShare=undefined;
          parsed.gardenAction=undefined;
          parsed.gardenCare=undefined;
          parsed.coupleQuestion=undefined;
          parsed.keepMessage=undefined;
        }
        if(finishedWithTool&&parsed.media)parsed.media={...parsed.media,bubbleIndex:0};
        const rawBubbles=Array.isArray(parsed.reply)?parsed.reply:body.input.app?.splitBubbles==='enabled'&&!parsed.media?
          parsed.reply.split(/\r?\n+/).map(line=>line.trim()).filter(Boolean):[parsed.reply];
        const single=body.input.app?.singleBubble==='enabled';
        const bubbles=single&&rawBubbles.length?[rawBubbles.join('\n\n')]:rawBubbles.slice(0,body.context.maxReplies??3);
        const chatActions=messageActions&&origin&&chatRepo?{...messageActions,receipt:issueChatReceipt(chatRepo,access.authorizedSession(req).id,
          {role:origin.role,source:origin.id,turn:body.turnId,attempt:body.attemptId,...messageActions,bubbles,verify:chatContext?.verify})}:undefined;
        const firstVisible=bubbles.length>0&&!messageActions?.retract.includes(0);
        const lastVisible=bubbles.length>0&&!messageActions?.retract.includes(bubbles.length-1);
        const media=mediaAction.safeParse(parsed.media);
        const garden=gardenAction.safeParse(parsed.gardenAction).data;
        const question=coupleQuestion.safeParse(parsed.coupleQuestion).data;
        const song=musicAction.safeParse(parsed.musicAction).data;
        const insights=insightPatch.safeParse(parsed.insights);
        const avatar=avatarAction.safeParse(parsed.avatarAction);
        const allowed=body.input.app?.media?.split(',')??[];
        const reaction=parsed.reaction.trim().replaceAll('\uFE0F','');
        const approvedReaction=body.input.app?.reactions?.split(/\s+/)
          .find(emoji=>emoji.replaceAll('\uFE0F','')===reaction)??'';
        const approvedAvatar=body.input.app?.avatarChange==='enabled'&&avatar.success?avatar.data:undefined;
        if(bar&&lastVisible&&(bar.event||parsed.amberAction==='invite'&&canOfferAmber&&!parsed.gameInvite&&!parsed.toysInvite&&!song)){
          commitBar=()=>commitAmber(bar,parsed.amberAction,canOfferAmber,barSession?bubbles:undefined);
        }
        result={...result,avatarSession:approvedAvatar?sessionBinding(owner):undefined,
          ...(built.musicIncluded&&{musicJudgmentCalls:calls>0?1:0}),
          reply:{bubbles,reaction:approvedReaction,...(chatActions&&{chatActions}),
            ...(firstVisible&&inviteCall&&!blockedTool&&!commitBar&&!parsed.toysInvite&&!parsed.gameInvite?{voiceCall:true}:{}),
            ...(lastVisible&&game&&{gameInvite:trailInvitation.safeParse(parsed.gameInvite).data}),
            ...(lastVisible&&mayOfferToys&&parsed.toysInvite===true&&!song&&toyOffer()&&{toysInvite:true}),
            ...(firstVisible&&!switchedMusic&&song&&listening?.includes(song.kind)&&musicAllowed()&&{musicAction:song}),
            ...(options?.question&&question&&{coupleQuestion:question}),
            ...(garden&&options?.garden?.includes(garden.task)&&{gardenAction:garden}),
            ...(options?.keep&&parsed.keepMessage===true&&{keepMessage:true}),
            ...(options?.care&&parsed.gardenCare===options.care&&{gardenCare:options.care}),
            ...(options?.calendar&&{calendarDraft:calendarDraft.safeParse(parsed.calendarDraft).data}),insights:insights.success?insights.data:undefined,avatarAction:approvedAvatar,
          musicShare:firstVisible&&built.musicIncluded&&musicOffer&&!reserved.has('music')&&(mcp||calls===1)&&musicAllowed()?parseMusicShare(musicOffer,parsed.musicShare):undefined,
          media:media.success&&!messageActions?.retract.includes(media.data.bubbleIndex)&&media.data.bubbleIndex<(single?rawBubbles.length:bubbles.length)&&allowed.includes(media.data.kind)&&
            (media.data.kind!=='image'||safeSceneDescription(media.data.description))?
            {...media.data,bubbleIndex:single?0:media.data.bubbleIndex}:undefined}};
      }else result={...result,text:normalized};
      validateMemory();
      if(body.stream){
        if(pending)await emit('delta',{text:pending});
        validateMemory();
      }
      if(suggestion&&memoryTools&&!blockedTool){
        controller.signal.throwIfAborted();
        memoryTools.suggest(suggestion);
      }
      if(commitBar){
        controller.signal.throwIfAborted();
        const card=commitBar();
        if(card)Object.assign((result as {reply:object}).reply,{amberCard:card});
      }
      if(name==='private-chat'||name==='character-diary'||name==='character-schedule')meter?.result('pending');
      if(contextEligible&&!describeCapabilities&&memoryRole&&memory&&body.memory&&meter?.peakInput!==undefined){
        try{memory.observePressure?.(memoryRole,meter.peakInput,snapshot.parameters.contextWindow)}
        catch{/* Optional background work must not interrupt a completed reply. */}
      }
      if(!body.stream)return result;
      reply.raw.end(frame('done',result));succeeded=true;return;
    }catch(error){
      meter?.result(controller.signal.aborted?'discarded':'invalid');
      // Only a still-authorized conversation may see a locally verified outcome.
      if(booking&&task&&toolTurn&&reply.raw.headersSent&&!reply.raw.destroyed&&!toolTurn.signal.aborted&&
        task.summary.effect!=='none'){
        try{
          toolTurn.beforeRound();
          validateMemory();
          const message=task.summary.effect==='committed'?booking.messages.saved:booking.messages.unknown;
          reply.raw.end(frame('done',{...diagnostics(),reply:{bubbles:[message],reaction:''}}));
          return;
        }catch{/* Fall through to the redacted error. */}
      }
      const reason=controller.signal.aborted?controller.signal.reason:error;
      const failure=reason instanceof ServiceError||reason instanceof DirectFailure?reason:new DirectFailure('upstream_connection_failed');
      const result={...diagnostics(failure.code),...(failure instanceof DirectFailure?failure.upstream:undefined),
        code:failure.code,billing:controller.signal.aborted?'unknown':undefined};
      if(!reply.raw.headersSent)return reply.code(failure.status).send({error:result});
      if(!reply.raw.destroyed)reply.raw.end(frame('error',result));
      return;
    }finally{
      if(task&&pilotTask){
        task.finish(succeeded?(clarify?'clarify':'success'):controller.signal.aborted?'cancelled':'failed');
        try{pilotTask.report(task.summary);}catch{/* Diagnostics never replay work. */}
      }
      if(inFlight)pendingBarEvents.delete(inFlight);
      if(trace)meter?.trace(trace.rounds);
      accounting?.finish(succeeded);
      budget?.close();
      release?.();
      toolTurn?.close();
      clearTimeout(timer);clearTimeout(idle);reply.raw.off('close',closed);if(counted)running--;
    }
  }
  const limit={bodyLimit:2*1024*1024};
  app.post(prefix,limit,(req,reply)=>generate(req,reply,'private-chat'));
  app.post<{Params:{scene:string}}>('/api/v1/b2/language/:scene',limit,(req,reply)=>generate(req,reply,req.params.scene));
}
