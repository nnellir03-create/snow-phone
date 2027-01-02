import {mediaAction,safeSceneDescription,chatMediaKinds} from './chat-media.ts';
import type {WorkflowSummary,WorkflowContext} from './workflow-tool.ts';
import {workflowProgress} from './private-workflow.ts';
import {logFailure} from '../runtime-log.ts';
import {privateDecision} from '../b1/private-decision.ts';
import {agentRecoveryV1} from '../prompts.ts';
import {appReads,fullyAnswered,readAppSnapshot,isWorkflowRead,workflowReadTools} from './app-snapshot.ts';
import {AgentTurn} from './agent-turn.ts';
import {withAppReply} from './app-replies.ts';
import {orderPriceReply} from './app-result-view.ts';
import {pluginAgent,pluginCatalog,type PluginSource} from './plugin-agent.ts';
import {amberRequest,amberGuidance,commitAmber,type AmberModel} from './amber-model.ts';
import type {SenseAccess} from './sense.ts';
import {contextTools} from './sense-tool.ts';
import {timeReader} from './time-tool.ts';
import {GenerationRun} from './app-tool-usage.ts';
import {billRole,billSource,type BillTask} from './token-bill.ts';
import {playback,writeTool} from './local-write.ts';
import {repeatedNote} from '../business/note-window.ts';
import {AgentTask,recallName,calendarTask,gardenReads,type TaskPilot} from './agent-task.ts';
import {AgentGate,AgentBudget,type AgentLimits} from './agent-resources.ts';
import {roleEvents,type AppChange} from './agent-runtime.ts';
import {dailyProof} from './account-daily.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import {topical} from '../memory/hybrid.ts';
import {memoryTurn,sceneReference,type MemoryService} from '../memory/service.ts';
import {once} from 'node:events';
import {AsyncLocalStorage} from 'node:async_hooks';
import type {FastifyInstance,FastifyReply,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {callModel, DirectFailure, displayEndpoint, target, toolEndpoint, redact} from '../b1/client.ts';
import {catalogName,chatProjection,conversationalForum,declinesTrail,gardenTask,
  trailInvitation,type ForumPilot,type PhonePilot} from './app-tool-policy.ts';
import {allowsSharedReading,asksForCapabilities,canOfferTakeout,canReadAppSnapshot,canRecallTurn,declinesCall,declinesLookup,declinesSpending,
  boardPrivacyBoundary,directAppPackages,discoveryReads,domain,firstReads,gardenLook,gardenNoteBlocked,libraryReadOnly,memoryPrivacyBoundary,notePrivacyBoundary,phoneRefused,privateGiftTools,profilePrivacyBoundary,
  priorLookup,privateNoteIntent,privateSocialTools,recentOrderPriceIntent,requestedUserDraft,orderMandate,paymentTarget,selectPrivateTools,spendsFunds} from './tool-selection.ts';
import {dreamSpecies,seedNames} from './couple-reading-tools.ts';
import {dreamGardenChatV1,appSnapshotV1,appToolInstruction,capabilityListV1,capabilityPromptV1,changedAppsV1,coupleActionsV1,
  directAppTurnV1,forumGenerationInstruction,forumReadInstruction,imageReplyV1,listeningInstructionV1,
  localWriteInstruction,musicChoicesV1,musicListInstruction,noToolsV1,noteReadInstruction,packagePromptsV1,
  personalActionsV1,phoneReadInstruction,plainChatInstructionV1,pluginPromptsV1,privateChatActionsV1,
  privateMemoryV1,privateSenseV1,roleReadInstruction,simulatedFundsV1,simulatedPlayerInstruction,
  singlePrivateV1,starTrailV1,taskPromptsV1,toysInvitationV1,voiceReplyV1} from '../prompts.ts';
import {runToolTurns,type ToolCall} from '../b1/tool-turns.ts';
import {diagnosticTool,ModelTrace} from '../b1/round-trace.ts';
import {dailyKind,singleDailyTool} from './daily-tools.ts';
import {canOffer,chatTasks,turnLocks,type PageAction} from './role-state.ts';
import {acquireChatRole,waitForDaily} from './account-jobs.ts';
import {privateWakeText,requestsWakeCancellation,wakeTurn,type WakeTurn} from './wake-service.ts';
import {desktopChatNoteV1,chatPicturesV1,chatDocumentsV1,chatHistoryV1} from '../prompts.ts';
import {plainWakeReply,wakeGuidance,wakeSchema} from './wake-model.ts';
import type {WakeCommand} from './wake-policy.ts';
import {packageTool} from './account-package-tools.ts';
import {voiceInvitation,pendingCall,reactionChoices,chatSelections} from './app-mcp.ts';
import type {ChatContext,ChatRef} from '../business/chat-context.ts';
import {historySearch,historyQuery} from '../tools/chat-history.ts';
import type {ConversationRepository} from '../business/conversation-repository.ts';
import {chatZone,sparkFact,standaloneSpark} from '../business/chat-spark.ts';
import {issueChatReceipt} from '../business/chat-actions.ts';
import type {BrowserToolBridge} from './browser-tool-bridge.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import {shortText} from './couple-reading-tools.ts';
import {fail, ServiceError, modelParams, parse, textInput, turnId,type Usage} from '../contracts.ts';
import {ContextBuilder, estimateText, LanguageScenes, memoryRoom, parseMusicOffer, parseMusicShare, projectMomentInput} from '../context.ts';
import {sessionBinding, type LocalAccess} from '../security.ts';
import {abortable,authorizedBodies,EndpointPolicy,httpsTransport,readBody,type Transport} from '../upstream.ts';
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
  'moment-update-with-image','moment-reply','book-discussion','forum-character-post','together-invite']);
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
const personal=z.strictObject({inlineGeneration:z.literal(true).optional(),appSnapshot:z.literal(true).optional(),dailyZone:z.string().min(1).max(80).refine(zone=>{
  try{new Intl.DateTimeFormat('en',{timeZone:zone});return true;}catch{return false;}
}).optional(),coupleSpace:z.literal(true).optional(),harvestComment:z.literal(true).optional(),mcp:z.literal(true).optional(),voiceCall:z.literal(true).optional(),amber:amberRequest.optional(),nativeMedia:z.literal(true).optional(),game:z.literal(true).optional(),toysRole:z.string().min(1).max(512).optional(),savedNotes:z.literal(true).optional(),catalog:giftContext.optional(),garden:z.array(gardenTask).min(1).max(3).optional(),care:z.enum(['water','sun','dust']).optional(),question:z.literal(true).optional(),keep:z.literal(true).optional(),calendar:z.literal(true).optional(),music:musicChoices.optional()});
const eventSlot={date:z.iso.date(),time:z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$|^$/)};
const eventTarget=z.strictObject({title:z.string().trim().min(1).max(80),...eventSlot});
const calendarDraft=z.union([eventTarget,
  z.strictObject({action:z.literal('move'),target:eventTarget,...eventSlot}),
  z.strictObject({action:z.literal('cancel'),target:eventTarget})]);
const chatSource=z.strictObject({role:z.string().min(1).max(256),id:z.string().min(1).max(256),zone:chatZone.optional()});
const timedProof=z.strictObject({role:chatSource.shape.role,day:z.iso.date(),zone:personal.shape.dailyZone.unwrap(),
  habitAt:z.int().positive().optional(),openedAt:z.int().positive().optional()});
const submission=z.strictObject({...identity,adaptive:z.literal(true).optional(),board:z.literal(true).optional(),
  chatDocuments:z.array(z.strictObject({part:z.number().int().min(1).max(8000),name:z.string().min(1).max(255),
    content:z.string().trim().min(1).max(12000)})).min(1).max(4).optional(),
  standaloneSpark:z.string().max(1024).optional(),
  chatImages:z.array(z.strictObject({kind:z.enum(['photo','sticker']),base64:z.string().min(24).max(240000)})).min(1).max(6).optional(),timed:timedProof.optional(),daily:dailyProof.optional(),sceneRef:sceneReference.optional(),chatSource:chatSource.optional(),personal:personal.optional(),memory:memoryTurn.optional(),input:textInput,stream:z.boolean(),toolConnectionId:z.uuid().optional(),changedApps:z.array(z.enum(['calendar','garden','reading'])).max(3).optional(),context:z.strictObject({
  history:modelParams.shape.history,maxReplies:modelParams.shape.maxReplies,callHistory:modelParams.shape.callHistory,
  weather:weatherPreference.extend({deviceId:z.uuid().optional()}).optional(),
  time:timePreference.optional()
})});
const bubble=z.string().trim().min(1).max(16000);
const stickerCatalog=z.array(z.tuple([z.int().nonnegative(),z.string().trim().min(1).max(32)])).min(1).max(64);
function stickerChoices(value?:string){
  if(value)try{return new Map(stickerCatalog.parse(JSON.parse(value)));}catch{}
  return new Map<number,string>();
}
// Ignore retired garden fields from older providers without losing otherwise valid replies.
const replySchema=z.strictObject({gardenCare:z.unknown().optional(),gardenAction:z.unknown().optional(),desktopNote:z.unknown().optional(),stickerIndex:z.unknown().optional(),toysInvite:z.unknown().optional(),reply:z.union([bubble,z.array(bubble).min(1).max(100)]),reaction:z.string().max(32).default(''),musicAction:z.unknown().optional(),
  coupleQuestion:z.unknown().optional(),coupleQuestionKind:z.unknown().optional(),
  gameInvite:z.unknown().optional(),amberAction:z.unknown().optional(),
  keepMessage:z.unknown().optional(),calendarDraft:z.unknown().optional(),media:z.unknown().optional(),insights:z.unknown().optional(),avatarAction:z.unknown().optional(),musicShare:z.unknown().optional()});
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
const limitedInsight=insightText.nullable().optional();
const limitedDialogue=replySchema.pick({reply:true,reaction:true,stickerIndex:true}).extend({
  insights:z.strictObject({thought:limitedInsight,perspective:limitedInsight,wish:limitedInsight}).optional()
});
const limitUsage=z.object({completion_tokens_details:z.object({reasoning_tokens:z.int().nonnegative()})});
const insightField=insightText.optional().catch(undefined);
const insightPatch=z.object({thought:insightField,perspective:insightField,wish:insightField})
  .transform(fields=>Object.fromEntries(Object.entries(fields).filter(([,value])=>value!==undefined)));
export {safeSceneDescription,chatMediaKinds};
const emptyArguments=z.strictObject({});
function noArgumentTool(name:string,description:string):PrivateTool{
  return {name,description,inputSchema:{type:'object',properties:{},additionalProperties:false},
    validateArguments:value=>emptyArguments.safeParse(value).success};
}
const voiceSelection=noArgumentTool('select_voice_reply',voiceReplyV1.description);
const imageSelection={
  name:'select_image_reply',description:imageReplyV1.description,
  inputSchema:{type:'object',properties:{description:{type:'string',description:imageReplyV1.scene}},required:['description'],additionalProperties:false},
  validateArguments:(value:unknown)=>z.strictObject({description:z.string().trim().refine(safeSceneDescription)}).safeParse(value).success
};
type ChatSelection={quotes?:{index:number;refs:string[]}[];withdraw?:string[];retract?:number[]};
// Apply the same visibility and media limits to tool replies and ordinary replies.
function visibleReply(parsed:z.infer<typeof replySchema>,body:z.infer<typeof submission>,retracted:readonly number[]=[]){
  const app=body.input.app;
  const media=mediaAction.safeParse(parsed.media).data;
  const single=app?.singleBubble==='enabled',limit=body.context.maxReplies??3;
  let raw=Array.isArray(parsed.reply)?parsed.reply:[parsed.reply];
  const originalCount=raw.length;
  if(!single&&app?.splitBubbles==='enabled'&&raw.length===1&&!retracted.length&&
     (media?.kind==='image'||!parsed.media&&!Array.isArray(parsed.reply))){
    raw=raw[0]!.split(/\r?\n+/).map(line=>line.trim()).filter(Boolean);
    if(media&&raw.length>limit){
      const tail=raw.slice(limit-1),paragraphs=tail.join('\n\n');
      raw=[...raw.slice(0,limit-1),paragraphs.length<=16000?paragraphs:tail.join('\n')];
    }
  }
  const bubbles=single&&raw.length?[raw.join('\n\n')]:raw.slice(0,limit);
  const reaction=parsed.reaction.trim().replaceAll('\uFE0F','');
  const offered=reactionChoices(app?.reactions);
  const approvedReaction=offered.find(emoji=>emoji===parsed.reaction.trim())??
    offered.find(emoji=>emoji.replaceAll('\uFE0F','')===reaction)??'';
  const approvedAvatar=app?.avatarChange==='enabled'?avatarAction.safeParse(parsed.avatarAction).data:undefined;
  const approvedMedia=media&&!retracted.includes(media.bubbleIndex)&&media.bubbleIndex<originalCount&&(single||media.bubbleIndex<bubbles.length)&&
    app?.media?.split(',').includes(media.kind)&&(media.kind!=='image'||safeSceneDescription(media.description))?
    {...media,bubbleIndex:single?0:media.bubbleIndex}:undefined;
  return {bubbles,approvedReaction,approvedAvatar,approvedMedia,
    firstVisible:bubbles.length>0&&!retracted.includes(0),
    lastVisible:bubbles.length>0&&!retracted.includes(bubbles.length-1)};
}

function resolveChatActions(refs:Map<string,ChatRef>,selection:ChatSelection,chat:ChatContext,single:boolean,found:readonly ChatRef[]){
  // Only the budgeted reference map may supply earlier user messages.
  // Read-only archives still require an explicit quote or a correction.
  const sources=new Set([chat.current,...chat.quotes,...found]);
  for(const ref of refs.values())if(ref.author==='user'&&!ref.archived)sources.add(ref);
  const correcting=!!selection.withdraw?.length;
  // Match visibleReply's merge order before signing the delivery receipt.
  const quotes=[];
  let lastIndex=-1;
  for(const item of (selection.quotes??[]).toSorted((a,b)=>a.index-b.index)){
    const index=single?0:item.index;
    if(lastIndex===index)continue;
    const key=item.refs.find(key=>refs.has(key)&&(correcting||sources.has(refs.get(key)!)));
    if(!key)continue;
    lastIndex=index;
    const {id,archived,attemptId,preview,bubbleId}=refs.get(key)!;
    quotes.push({index,refs:[{id,...(archived&&{archived}),...(attemptId&&{attemptId}),...(bubbleId&&{bubbleId}),preview}]});
  }
  const withdraw=(selection.withdraw??[]).map(key=>{
    const {id,revision}=refs.get(key)!;
    return {id,revision};
  });
  const retract=selection.retract??[];
  if(quotes.length||withdraw.length||retract.length)return {quotes,withdraw,retract};
}
const emojiOnly=new RegExp('^[\\p{RGI_Emoji}\\p{Extended_Pictographic}]+$','v');
function finalReplyFields(value:unknown,wake:WakeTurn|undefined,choices:string[]){
  const reply=plainWakeReply(value,wake);
  if(!choices.length||!reply||typeof reply!=='object'||!('reaction' in reply)||
    !('reply' in reply)||!Array.isArray(reply.reply)||!reply.reply.length)return reply;
  const {reaction,...rest}=reply;
  if(reaction===null)return rest;
  const emoji=(item:unknown)=>typeof item==='string'&&item.length<=64&&emojiOnly.test(item.trim());
  if(Array.isArray(reaction))return reaction.length<=12&&reaction.every(emoji)?rest:reply;
  if(typeof reaction!=='string')return reply;
  const text=reaction.trim();
  if(!text)return rest;
  const key=text.replace(/[\uFE0E\uFE0F]$/u,'');
  const approved=choices.find(item=>item===text)??choices.find(item=>item.replace(/[\uFE0E\uFE0F]$/u,'')===key);
  if(approved)return {...rest,reaction:approved};
  // A restricted catalog is an authority boundary. Ignore unknown emoji,
  // but never reinterpret a known reaction withheld on this turn.
  return !reactionChoices(key+' '+key+'\uFE0F').length&&emoji(text)?rest:reply;
}
function replyTool(reactions:string|undefined,formats:readonly {name:string}[],limit:number,suggest:boolean,stickers:Map<number,string>,refs?:Map<string,ChatRef>,wake?:WakeTurn,board=false,trace?:ModelTrace,single=false,readOnly=false){
  const choices=reactionChoices(reactions);
  const control=wakeSchema(wake);
  if(!choices.length&&!formats.length&&!suggest&&!refs?.size&&!stickers.size&&!control&&!board)return;
  const available=Array.from(refs?.keys()??[]);
  // The context builder registers current bubbles first, in sending order.
  // Only publish short IDs already present in this turn's budgeted map.
  const current=refs?.get('m1');
  const currentKeys=available.filter(key=>{
    const ref=refs!.get(key)!;
    return ref.id===current?.id&&ref.author==='user'&&!ref.archived;
  });
  const withdrawable=readOnly?[]:available.filter(key=>{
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
  const makeSchema=(advertised:boolean)=>z.strictObject({
    reply:z.array(bubble).min(withdrawable.length?0:1).max(!advertised&&single&&available.length?100:limit),
    ...(available.length&&{
      quotes:z.array(z.strictObject({index:!advertised&&single?z.int().nonnegative():index,
        refs:advertised?z.array(z.enum(available)).length(1):z.array(z.string().min(1).max(64)).min(1)}))
        .refine(items=>!items.length||items.some(item=>item.refs.some(key=>refs?.has(key))))
        .describe(privateChatActionsV1.quotes+privateChatActionsV1.currentSources(currentKeys,limit)+
          (readOnly&&available.includes('h1')?chatHistoryV1.quotes:'')).optional(),
      ...(!readOnly&&{retract:z.array(index).max(limit).refine(distinct).describe(privateChatActionsV1.retract).optional()})
    }),
    ...(withdrawable.length&&{withdraw:z.array(z.enum(withdrawable)).refine(distinct).describe(privateChatActionsV1.withdraw).optional()}),
    ...(!readOnly&&{insights:z.strictObject({thought:field,perspective:field,wish:field}).optional()}),
    ...(board&&{desktopNote:z.string().trim().min(1).max(120).describe(desktopChatNoteV1.trim()).optional()}),
    ...(stickers.size&&{stickerIndex:z.int().nonnegative().refine(i=>stickers.has(i)).describe('Send one fitting sticker by its listed index.').optional()}),
    ...(choices.length&&{reaction:z.enum(choices).describe(packagePromptsV1.emoji).optional()}),
    ...(suggest&&{memoryCandidate:z.enum(['fact','preference']).describe(packagePromptsV1.candidate).optional()}),
    ...(control&&{wakeControl:control.optional()}),
    ...(kinds.length&&{media:media.optional()})
  });
  // Ask for one source. Accept redundant selections without a correction round.
  const schema=makeSchema(false);
  const {$schema,...inputSchema}=z.toJSONSchema(makeSchema(true),{io:'input'});
  return {name:'finish_private_reply',description:readOnly?chatHistoryV1.finish:available.length?privateChatActionsV1.finish:packagePromptsV1.finish,inputSchema,
    validateArguments(value:unknown){
      const result=schema.safeParse(finalReplyFields(value,wake,choices));
      const round=trace?.rounds.at(-1);
      if(!result.success){
        // Field names come exclusively from the offered schema, never from
        // a provider's object keys, nested paths or validation messages.
        const key=result.error.issues.some(issue=>issue.code==='unrecognized_keys'&&!issue.path.length)
          ?undefined:result.error.issues[0]?.path[0];
        if(round)round.replyIssue=typeof key==='string'&&Object.hasOwn(schema.shape,key)?key:'unknown';
        return false;
      }
      // Zod infers conditionally offered fields as unknown even after validating them.
      const {reply,quotes=[],withdraw=[],retract=[],media}=result.data as ChatSelection&{reply:string[];media?:unknown};
      const unavailable=new Set(withdraw);
      const valid=!reply.length?withdraw.length>0&&Object.keys(result.data).every(k=>k==='reply'||k==='withdraw'):
        !(single&&reply.length>1&&(retract.length||reply.join('').length>16000))&&
        quotes.every(item=>item.index<reply.length&&item.refs.every(key=>!unavailable.has(key)))&&
        retract.every(i=>i<reply.length)&&!(media&&retract.includes(0));
      if(!valid&&round)round.replyIssue='combination';
      return valid;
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

// Resolve local reads before browser actions. Only the browser bridge charges
// its own receipts, and a daily child needs the parent's gateway slot.
async function resolvePrivateTools(calls:readonly ToolCall[],options:{
  request:FastifyRequest['raw'];signal:AbortSignal;budget:AgentBudget;
  memoryTools:ReturnType<MemoryService['openTools']>|undefined;validateMemory:()=>void;
  contextReads:ReturnType<typeof contextTools>;toolTurn?:ReturnType<BrowserToolBridge['begin']>;
  formats:readonly {name:string}[];mediaChosen:boolean;singlePass:boolean;work?:ReturnType<typeof workflowProgress>;
}){
  const {request,signal,budget,memoryTools,validateMemory,contextReads,toolTurn,formats,mediaChosen}=options;
  const toolSignal=toolTurn?.signal??signal;
  const results=[];
  const memoryCalls=calls.filter(call=>memoryTools?.has(call.name));
  if(memoryTools&&memoryCalls.length){
    if(memoryCalls.some(call=>memoryTools.isWrite(call.name))){
      if(calls.length!==1)return fail(400,'memory_change_must_be_separate');
      budget.requireSummary({status:'unavailable'});
    }
    for(const call of memoryCalls){
      const value=await memoryTools.use(call,toolSignal,validateMemory);
      budget.result(value);
      results.push({callId:call.callId,value});
    }
  }
  const observations=calls.filter(call=>contextReads.names.includes(call.name));
  for(const call of observations){
    const value=await contextReads.read(call,toolSignal);
    budget.result(value);
    results.push({callId:call.callId,value});
  }
  const choices=calls.filter(call=>formats.some(format=>format.name===call.name));
  if(choices.length>1||choices.length&&mediaChosen)throw new DirectFailure('duplicate_media_choice',400);
  const actions=calls.filter(call=>!choices.includes(call)&&!memoryCalls.includes(call)&&!observations.includes(call));
  if(actions.length){
    if(!toolTurn)return fail(403,'app_tool_permission_denied');
    const resolve=()=>toolTurn.resolve(actions);
    const receipts=!options.singlePass&&actions.some(call=>dailyKind(call.name))?await waitForDaily(request,signal,resolve):await resolve();
    if(options.work)for(const result of receipts){
      const call=actions.find(c=>c.callId===result.callId);
      if(!call)throw new DirectFailure('invalid_tool_results');
      toolSignal.throwIfAborted();
      options.work.receipt(call,result.value);
    }
    results.push(...receipts);
  }
  return {results,choice:choices[0]};
}

type PrivateTool=Parameters<typeof runToolTurns>[1][number];
type Personal=z.infer<typeof personal>;
type OfferOptions={
  options?:Personal;gardenNotes?:boolean;last?:string;changedApps?:readonly AppChange[];
  fixed:boolean;flexible:boolean;library:boolean;game:boolean;listening?:Personal['music'];
  priceRoutes?:readonly string[];directory?:readonly string[];discovery:boolean;musicAllowed:()=>boolean;musicComment:boolean;social:boolean;
};

// Only project a granted tool onto this plant's available tasks. Never broaden its validator.
function gardenOffer(bound:PrivateTool,tasks:readonly string[],notes=true):PrivateTool{
  const inputSchema=structuredClone(bound.inputSchema);
  const properties=inputSchema.properties as Record<string,unknown>;
  properties.task={type:'string',enum:tasks,description:'Choose one currently available task for this plant.'};
  delete properties.generateNote;
  if(!notes||bound.name==='manage_shared_garden'&&!tasks.includes('leave_note'))delete properties.message;
  return {...bound,inputSchema,validateArguments(value){
    if(!bound.validateArguments(value))return false;
    const args=value as Record<string,unknown>;
    return !Object.hasOwn(args,'generateNote')&&(notes||!Object.hasOwn(args,'message'))&&tasks.includes(String(args.task));
  }};
}

function catalogPrices(reads:PrivateTool[],catalog:NonNullable<Personal['catalog']>,routes?:readonly string[]){
  const spending=reads.filter(t=>spendsFunds(t.name));
  if(!spending.length)return;
  const prices:Record<string,number>={};
  for(const t of spending){
    if(routes&&!routes.includes(domain(t.name)??''))continue;
    if(!catalog.tools.includes(t.name as typeof catalog.tools[number]))continue;
    const properties=t.inputSchema.properties as Record<string,{enum?:string[]}>;
    for(const item of properties?.product?.enum??properties?.dish?.enum??[]){
      if(catalog.prices[item])prices[item]=catalog.prices[item]!;
    }
  }
  return prices;
}

const allowedMusic=new Map([['listen_invite','invite'],['song_share','share'],['song_like','like'],
  ['song_comment','comment'],['share_music_comment','manage']] as const);

function privateOffers(granted:PrivateTool[],eligible:PrivateTool[],input:z.infer<typeof textInput>,config:OfferOptions){
  const {options,last,changedApps,listening,library,discovery}=config;
  const selection=config.fixed?undefined:selectPrivateTools(granted,input,{
    last,changedApps,directory:config.directory,changeGrants:eligible,calendar:options?.calendar,listening,discovery,library,savedNotes:options?.savedNotes
  });
  let reads=selection?.tools.map(tool=>tool.name==='manage_shared_music'&&listening?.includes('manage')?tool:
    chatProjection(tool,input.current.text,!!input.app?.sharedPlayback))??granted;
  let prices;
  if(config.flexible){
    const invitation=config.game&&granted.find(t=>t.name==='invite_star_trail');
    if(invitation)reads.push(invitation);
    for(const name of ['manage_shared_garden','tend_shared_plant']){
      const bound=granted.find(t=>t.name===name);
      if(!bound)continue;
      reads=reads.filter(t=>t.name!==name);
      const tasks=name==='manage_shared_garden'?options?.garden:options?.care&&[options.care];
      if(tasks)reads.push(gardenOffer(bound,tasks,config.gardenNotes));
    }
    if(options?.catalog){
      const allowed=options.catalog.tools.filter(name=>name!=='place_takeout_order'||canOfferTakeout(input));
      reads=privateGiftTools(granted,reads,input.current.text,allowed);
      prices=catalogPrices(reads,options.catalog,config.priceRoutes);
    }
  }
  if(config.social)reads=privateSocialTools(granted,reads,input,conversationalForum);
  if(discovery){
    const noteBlocked=notePrivacyBoundary(input.current.text)||
      input.history.some(m=>m.role==='user'&&notePrivacyBoundary(m.text));
    for(const tool of eligible){
      const item=packageTool(tool.name);
      if(!item)continue;
      if(['get_couple_overview','read_garden_journal'].includes(item.name)&&!options?.coupleSpace)continue;
      if(item.name==='comment_garden_harvest'&&(!options?.harvestComment||noteBlocked))continue;
      if(item.name==='read_shared_discussion'&&!reads.some(t=>t.name==='read_shared_reading_position'))continue;
      if(item.name==='couple_question'&&!options?.question||item.name==='keep_message'&&(!options?.keep||noteBlocked))continue;
      if(item.pack==='notes'&&(!options?.savedNotes||noteBlocked||
        item.risk>2&&libraryReadOnly(input.current.text)))continue;
      if(item.name==='send_takeout_gift'&&!canOfferTakeout(input))continue;
      if(item.pack==='music'){
        const kind=allowedMusic.get(item.name);
        if(!kind||!listening?.includes(kind)||!config.musicAllowed())continue;
        if(item.name==='share_music_comment'&&!config.musicComment)continue;
      }
      reads.push(tool);
    }
  }
  reads=reads.filter(t=>{
    const route=packageTool(t.name)?.pack??domain(t.name);
    return !route||!isWorkflowRead(t.name)&&t.name!=='manage_shared_music'&&t.name!=='use_x_forum'||
      !declinesLookup(input,[route]);
  });
  return {reads,changes:selection?.changes??[],prices};
}

type ChatInput=z.infer<typeof textInput>;
const readingSummary=z.strictObject({title:z.string().min(1).max(60),chapter:z.string().max(40).optional()});
function restrictReading(app:NonNullable<ChatInput['app']>,allowed:boolean){
  // Only the title and chapter can be disclosed, never a raw excerpt or exact offset.
  if(allowed&&app.readingPosition){
    try{
      app.readingPosition=JSON.stringify(readingSummary.parse(JSON.parse(app.readingPosition)));
      return;
    }catch{/* Untrusted preview. */}
  }
  delete app.readingPosition;
}

function restrictPhone(name:string,app:NonNullable<ChatInput['app']>){
  const {phonePreview:preview,phoneContext}=app;
  if(preview?.trimStart().startsWith('{')){
    try{
      const data=JSON.parse(preview);
      if('notes' in (data.data??{})||data.availableApps?.includes('备忘录'))delete app.phonePreview;
      else if(Array.isArray(data.data?.calendar)){
        // Old clients flatten generated anniversaries into ordinary all-day entries.
        // Never forward that ambiguous shape to a model, even after an earlier grant.
        const rows=data.data.calendar;
        data.data.calendar=rows.filter((row:unknown)=>!legacyAnniversary(row,'title'));
        if(rows.length!==data.data.calendar.length)app.phonePreview=JSON.stringify(data);
      }
    }catch{delete app.phonePreview;}
  }
  if(name==='phone-sync'&&phoneContext?.trimStart().startsWith('{')){
    try{
      const context=JSON.parse(phoneContext);
      if(Array.isArray(context.refs)){
        const refs=context.refs.filter((ref:{kind?:string})=>
          !(['Calendar entry','日程'].includes(ref?.kind??'')&&legacyAnniversary(ref,'text')));
        if(refs.length!==context.refs.length)app.phoneContext=JSON.stringify({...context,refs});
      }
    }catch{return fail(400,'invalid_phone_context');}
  }
}

function restrictScene(input:ChatInput,name:string,scope:string){
  if(scope!=='game')input.history=[];
  delete input.memories;
  delete input.worldbook;
  delete input.worldbookLayout;
  delete input.worldbookLimited;
  if(scope==='moments')projectMomentInput(input,name==='moment-reply');
}

function sceneQuery(input:ChatInput,name:string,scope:string){
  if(scope==='shopping'||name==='together-invite-generate')return '';
  // Generated instructions, book quotations and photo placeholders are not user search requests.
  if(scope==='book'&&input.current.text==='Write one brief reading annotation about the supplied passage.'||
    scope==='invitation'&&input.current.text==='The user shared a photo.')return '';
  if(scope==='book'||scope==='invitation')return input.current.text;
  if(scope==='garden')return ''; // The scene binding reads both species names from the original record.
  const text=input.current.text;
  // Automatic publication has no public topic. Never search with its generation instruction.
  if(scope==='moments'&&name!=='moment-reply'&&(
    /^write a new post for moments[.!]?$/i.test(text.trim())||
    text.trim()==='Write a text-only post for Moments. Leave imageDescription empty.'))return '';
  if(name==='moment-reply'&&!topical(text)&&!memoryPrivacyBoundary(text))
    return (input.app?.post||text).slice(0,500);
  return text.slice(0,500);
}

export function registerPrivateChat(app:FastifyInstance,access:LocalAccess,repository:ConfigRepository,
  transport:Transport|undefined,headers:Record<string,string>,deadlines?:{first:number;idle:number;total:number},bridge?:BrowserToolBridge,memory?:Pick<MemoryService,'prepare'|'current'|'recall'>&Partial<Pick<MemoryService,'openTools'|'recordSkippedRecall'|'observePressure'|'userProfile'|'conversationSummary'|'recallBudget'|'bindScene'>>,syntheticCalendarPilot:boolean|'get_upcoming_events'=false,agentLimits?:AgentLimits,strict=false,syntheticSchedulePilot=false,
  syntheticGardenPilot?:'get_garden_status'|'get_garden_tasks',musicListRole?:string,forumPilot?:ForumPilot,phonePilot?:PhonePilot,notePilot?:import('./note-scope.ts').NotePilot,reader?:import('./role-read.ts').RoleRead,taskPilot?:TaskPilot,agents=new AgentGate(agentLimits),chat?:Transport,
  conversations?:Pick<import('../business/conversation-repository.ts').ConversationRepository,'canInviteToToys'>,sense?:SenseAccess,
  timeAllowed?:(req:FastifyRequest)=>boolean,amber?:AmberModel,accountActive?:(req:FastifyRequest)=>boolean,plugins?:PluginSource,
  chatRepo?:ConversationRepository,accountRepo?:ProfileRepository,singleDecision=true,standalone=false){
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
    const owner=access.authorize(req),body=parse(submission,req.body);
    if(accountRepo&&(name==='desktop-note-plan'||name==='together-invite-generate'||name==='habit-wake-up')){
      const proof=body.timed;
      if(!proof||!accountActive?.(req)||billRole(req)!==proof.role||body.stream||body.memory||body.personal||
        body.daily||body.sceneRef&&(name!=='together-invite-generate'||body.sceneRef.role!==proof.role)||body.chatSource||body.toolConnectionId)return fail(403,'timed_event_invalid');
      const event=roleEvents.timed(accountRepo,name,proof,body.input.app);
      if(!event)return fail(403,'timed_event_invalid');
      // A page timer yields to a private turn and cannot preempt another contact.
      let started=false;
      const result=await agents.duringContact(proof.role,signal=>{
        started=true;
        return runScene(req,reply,name,owner,body,{...event,signal});
      });
      if(!started)return fail(409,'timed_event_busy');
      return result;
    }
    if(body.timed)return fail(403,'timed_event_invalid');
    return runScene(req,reply,name,owner,body);
  }
  async function runScene(req:FastifyRequest,reply:FastifyReply,name:string,owner:string,body:z.infer<typeof submission>,
    timed?:{current:()=>boolean;dispatch:()=>boolean;signal:AbortSignal}){
    const entered=performance.now(),now=Date.now();
    const connection=body.toolConnectionId;
    const isChat=name==='private-chat';
    if(body.chatDocuments&&!isChat)return fail(400,'invalid_request');
    const invitationPhoto=name==='together-invite'&&body.input.app?.invitationKind==='photo'&&
      body.chatImages?.length===1&&body.chatImages[0].kind==='photo';
    if(!isChat&&(body.board||body.chatImages&&!invitationPhoto))return fail(400,'invalid_request');
    const daily=name==='character-schedule'||name==='character-diary';
    const proof=body.daily;
    if(proof&&(!daily||name!=='character-'+proof.kind||proof.day!==body.input.app?.day||
        body.stream||body.memory||body.personal||body.sceneRef||body.chatSource||connection))
      return fail(403,'daily_task_invalid');
    const dailyEvent=proof&&accountRepo?.dailyDispatch?roleEvents.daily(accountRepo,proof,body.input.history):undefined;
    if(daily&&accountRepo?.dailyDispatch&&!dailyEvent)return fail(403,'daily_task_invalid');
    if(connection&&(!bridge||!isChat||!body.stream))return fail(400,'invalid_tool_transport');
    if(taskPilot?.kind==='calendar'&&taskPilot.recoverTurn===body.turnId&&!connection)
      return fail(403,'app_tool_permission_denied');
    const attempt=owner+':'+body.attemptId;
    for(const [id,until] of attempts)if(until<=now)attempts.delete(id);
    if(attempts.has(attempt))return fail(409,'duplicate_attempt');
    if(attempts.size>=2048)return fail(429,'too_many_attempts');
    if(running>=4)return fail(429,'too_many_requests');
    const author=name==='forum-character-post'?body.input.app?.roleRef:undefined;
    if(name==='forum-character-post'){
      if(!author||author.length>128||!bridge?.forumAuthor(author))return fail(403,'app_tool_permission_denied');
      if(body.input.history.length||body.input.memories||body.input.userAvatar||connection)
        return fail(400,'invalid_local_request');
      delete body.input.app!.roleRef;
    }
    const scene=scenes.get(name,body.stream?'stream':'text');
    const snapshot=repository.snapshot();
    // A page write can verify this turn from a separate request without device keys.
    // Bind only the live model check to the originating attempt.
    const sameRevision=()=>repository.snapshot().revision===snapshot.revision;
    const modelCurrent=repository.device?AsyncLocalStorage.bind(sameRevision):sameRevision;
    const {temperature,topP,frequency,presence,tokens}=snapshot.parameters;
    const outputBudget=tokens??scene.defaultOutput??4096;
    const moments=['moment-reply','moment-update','moment-update-with-image'].includes(name);
    const gardenNote=name==='garden-note';
    const activity=name==='book-discussion'?'book':name==='shopping-recommendation'?'shopping':
      name==='together-invite'||name==='together-invite-generate'?'invitation':undefined;
    const contextWindow=isChat||moments||gardenNote||activity&&body.sceneRef?snapshot.parameters.contextWindow:null;
    const byTurns=isChat&&!body.personal?.amber?.eventId;
    // Only ordinary account chat selects history by turns alone. Local chat and bar events keep their window.
    const accountTurns=byTurns&&!!accountRepo;
    const inputLimit=accountTurns?Infinity:contextWindow==null?24000:(contextWindow-outputBudget)*3;
    if(inputLimit<=0)return fail(422,'context_budget_exceeded');
    const toolOwner=connection?access.authorizedSession(req):undefined;
    // Read the live binding on every check, including after awaiting the model.
    const bridgeRole=()=>toolOwner&&connection?bridge?.boundRole(toolOwner,connection):undefined;
    const matchesRole=(role:string)=>!connection||!!toolOwner&&bridgeRole()===role;
    const allows=(tool:string)=>!!(toolOwner&&connection&&bridge?.allows(toolOwner,connection,tool));
    const pilotTask=connection?taskPilot:undefined;
    const regularChat=isChat&&!pilotTask;
    // Foreground chat is owned by the open request. Non-chat jobs and explicitly
    // bounded test hosts keep their independent deadlines.
    const waitForReply=regularChat&&!deadlines;
    const timeouts=deadlines??{first:30000,idle:20000,total:45000};
    const binding=pilotTask&&toolOwner&&connection?bridge!.taskBinding(toolOwner,connection):undefined;
    const booking=pilotTask?.kind==='calendar'?pilotTask:undefined;
    if(booking&&booking.recoverTurn!==undefined&&booking.recoverTurn!==body.turnId)
      return fail(403,'app_tool_permission_denied');
    const recall=pilotTask?.kind==='memory'?pilotTask:undefined;
    const appRead=recall?.app==='music'?'manage_shared_music':'get_calendar_events';
    const scope=recall?[appRead]:booking?calendarTask:gardenReads;
    const expectedRole=recall?'synthetic-f3-'+recall.app:booking?'synthetic-f3-write':'synthetic-f3-garden';
    if(pilotTask&&(binding?.role!==expectedRole||pilotTask.accept(body.input.current.text)!==true))
      return fail(403,'app_tool_permission_denied');
    const musicListOnly=!!musicListRole&&strict&&bridgeRole()===musicListRole;
    const forumRead=forumPilot&&strict&&bridgeRole()===forumPilot.role?forumPilot.action:undefined;
    const localAction=bridge?.localAction;
    const serverCalendar=bridge?.serverCalendar;
    const roleRead=connection?reader:undefined;
    const notes=connection?notePilot:undefined;
    const privateOwner=!!bridge?.privateOwner&&isChat&&!strict;
    // Only the account host injects this capability. Owner-mode app grants are independent.
    const amberEnabled=!!amber&&!!accountActive&&isChat&&!strict;
    const amberRef=body.personal?.amber;
    const amberEvent=!!amberRef?.eventId;
    const barSession=amberRef?.chatSession;
    if(barSession&&(!amberEvent||amberRef?.eventId!==amberRef?.turnSource||body.memory))
      return fail(403,'app_tool_permission_denied');
    if(amberEvent){
      if(!amberEnabled||connection)return fail(403,'app_tool_permission_denied');
      // Bar turns never authorize another app action or a second model round.
      body.personal={amber:amberRef};
    }
    const draftOnly=privateOwner&&!pilotTask&&!amberEvent&&requestedUserDraft(body.input);
    if((amberEvent||draftOnly)&&body.input.app){
      for(const key of ['media','avatarChange','sharedPlayback','musicComments','readingPosition','phonePreview','memeSearch','stickers'])
        delete body.input.app[key];
      if(draftOnly)delete body.input.app.reactions;
    }
    const mcp=!!(privateOwner&&accountActive?.(req)&&body.personal?.mcp&&!pilotTask&&!amberEvent);
    if(privateOwner&&body.input.app?.phonePreview&&(!allows('inspect_phone_app')||phoneRefused(body.input)))delete body.input.app.phonePreview;
    if(bridge?.privateOwner&&body.input.app?.readingPosition!==undefined){
      restrictReading(body.input.app,allows('leave_reading_bubble')&&allowsSharedReading(body.input));
    }
    if(body.input.app)restrictPhone(name,body.input.app);
    const inspection=connection?phonePilot:undefined;
    const restricted=pilotTask||reader||forumRead||phonePilot||notePilot||serverCalendar||localAction;
    if((restricted||musicListOnly)&&body.input.app){
      if(restricted)delete body.input.app.memeSearch;
      if(pilotTask){delete body.input.app.characterActivity;delete body.input.app.media;delete body.input.app.avatarChange;}
      delete body.input.app.musicComments;
      delete body.input.app.sharedPlayback;
      delete body.input.app.phonePreview;
      delete body.input.app.readingPosition;
    }
    const stickers=stickerChoices(regularChat&&!strict&&!restricted&&!musicListOnly?body.input.app?.stickers:undefined);
    if(body.input.app?.stickers!==undefined){
      if(stickers.size)body.input.app.stickers=JSON.stringify([...stickers]);
      else delete body.input.app.stickers;
    }
    const musicAllowed=()=>allows('manage_shared_music');
    if(body.input.app?.sharedPlayback&&!musicAllowed())delete body.input.app.sharedPlayback;
    const musicOffer=body.input.app?.musicComments&&musicAllowed()?parseMusicOffer(body.input.app.musicComments):undefined;
    if(body.input.app?.musicComments!==undefined&&!musicOffer)delete body.input.app.musicComments;
    const reference=isChat?body.memory:undefined;
    const unboundMemory=isChat&&!reference&&(!!memory||taskPilot?.kind==='memory');
    const source=recall?.service??memory;
    if(taskPilot?.kind==='memory'&&body.memory&&!recall)return fail(403,'memory_forbidden');
    if(recall&&!reference)return fail(403,'memory_forbidden');
    const memoryRole=source&&reference?source.prepare(owner,reference,body.turnId,body.input):undefined;
    if(unboundMemory){
      // Without a turn binding, neither role ownership nor event provenance can
      // be verified. Keep the current input, never infer a role from the session.
      body.input.history=[];
      body.input.memories=[];
    }
    const origin=body.chatSource;
    if(origin&&(!chatRepo||!isChat||amberEvent||strict||pilotTask||body.input.current.id!==body.turnId||
        memory&&(memoryRole!==origin.role||reference?.message!==origin.id)||
        accountActive&&!accountActive(req)||amberRef&&amberRef.role!==origin.role||
        !matchesRole(origin.role)))
      return fail(403,'app_tool_permission_denied');
    const chatEvent=origin?roleEvents.chat(chatRepo!,origin,body.turnId,body.input.current.text,body.context.history,inputLimit):undefined;
    const chatContext=chatEvent?.context;
    // Consult both histories for objections. Only the bound conversation may
    // supply a prior target when the account page sends an empty or stale history.
    const dialogue=chatContext?.history;
    const policyInput=dialogue?{...body.input,history:[...body.input.history,...dialogue],dialogue}:body.input;
    if(privateOwner&&body.input.app){
      if(phoneRefused(policyInput))delete body.input.app.phonePreview;
      if(!allowsSharedReading(policyInput))delete body.input.app.readingPosition;
    }
    const canRecall=!!(recall&&memoryRole&&recall.service.writer.permissions(memoryRole).read);
    // Memory is a server capability bound to the persisted user message. It does
    // not require a browser bridge or a grant for another application.
    const matchingAmberRole=()=>!!amberRef&&!!accountActive?.(req)&&(!memoryRole||memoryRole===amberRef.role)&&
      matchesRole(amberRef.role);
    const bar=amberEnabled&&amberRef&&!draftOnly&&!pilotTask&&matchingAmberRole()?
      barSession&&amberRef.eventId?
        amber?.gameSnapshot?.(amberRef.role,barSession,amberRef.eventId,body.turnId,body.input.current.text):
        amber?.snapshot(amberRef.role,body.turnId,'private',amberRef.eventId,amberRef.turnSource,body.input.current.text):undefined;
    if(amberEvent!==!!bar?.event)return fail(403,'app_tool_permission_denied');
    if(barSession){
      // Only the server's verified bar transcript may supply conversation history.
      body.input.history=bar?.history?.slice(-100)??[];
    }
    const barText=bar?.event==='say';
    const sceneScope=moments?'moments':gardenNote?'garden':barSession&&bar?'game':activity;
    if(body.sceneRef&&(!sceneScope||!memory?.bindScene||body.memory||connection||strict||
      accountActive&&!accountActive(req)||sceneScope==='game'&&body.sceneRef.role!==amberRef?.role||
      billRole(req)&&billRole(req)!==body.sceneRef.role))
      return fail(403,'memory_forbidden');
    if(activity){
      delete body.input.memories;
      if(memory?.bindScene&&activity!=='book'){
        body.input.history=[];
        if(activity==='shopping'&&body.input.app)body.input.app.conversation='[]';
      }
    }else if(sceneScope)restrictScene(body.input,name,sceneScope);
    const sceneRead=body.sceneRef&&sceneScope?memory!.bindScene!(owner,body.sceneRef,sceneScope,sceneQuery(body.input,name,sceneScope),body.input):undefined;
    if(sceneRead&&!activity)Object.assign(body.input,sceneRead.books);
    if(barSession)body.context.history=Math.min(6,body.context.history??6);
    let sceneContext:object|undefined=sceneScope?{scope:sceneScope,reason:'unbound',recent:0,memories:0}:undefined;
    const contextEligible=!amberEvent&&regularChat&&!strict&&!draftOnly;
    const skipRecall=regularChat&&!strict&&!amberEvent&&declinesLookup(policyInput,['memory']);
    if(skipRecall)body.input.memories=[];
    const summary=contextEligible&&!skipRecall&&origin&&memoryRole&&body.context.history!==0?
      memory?.conversationSummary?.(memoryRole,origin.id):undefined;
    // Keep the original history for consent and tool checks. Only the model
    // receives the compressed view, and only while its evidence remains valid.
    const compressed=summary&&origin?chatRepo!.chatContext(origin,body.turnId,body.input.current.text,
      Number.MAX_SAFE_INTEGER,inputLimit,summary.end):undefined;
    if(compressed&&summary){
      compressed.summary=summary.text;
      compressed.dialogueReview=summary.review;
    }
    const profile=contextEligible&&!skipRecall&&!profilePrivacyBoundary(policyInput.current.text)&&origin&&memoryRole&&reference?memory?.userProfile?.(memoryRole):undefined;
    const history=compressed??chatContext;
    const modelHistory=profile&&history?{...history,spaceProfile:profile.text}:history;
    const memoryTools=contextEligible&&memory&&reference&&memoryRole&&
      !localAction&&!roleRead&&!notes&&!serverCalendar&&!phonePilot&&!forumRead&&!musicListOnly&&!syntheticCalendarPilot?
      memory.openTools?.(owner,reference,body.turnId,body.attemptId,!skipRecall):undefined;
    const perception=contextEligible?sense?.bind(req,body.turnId,memoryRole):undefined;
    // A stale browser may still submit a time after another page disabled it.
    if(body.context.time&&timeAllowed&&!timeAllowed(req))delete body.context.time;
    let timeBlock:string|undefined;
    if(isChat&&body.context.time){
      const captured=sampledTime(body.context.time);
      if(captured===undefined)return fail(400,'invalid_time_context');
      if(Math.abs(now-captured)<=clockSkewLimit)timeBlock=timeContextPrompt(body.context.time);
    }
    const clock=timeAllowed&&timeBlock&&body.context.time?timeReader(body.context.time,()=>timeAllowed(req)):undefined;
    const contextReads=contextTools(perception,contextEligible?clock:undefined);
    // The billing header is at most a role hint. A persisted, live user
    // message and any stronger role bindings must agree before discovery.
    const boundRole=()=>toolOwner&&connection?bridgeRole():
      memoryRole??perception?.role??(matchingAmberRole()?amberRef?.role:undefined)??origin?.role;
    const pluginRole=plugins&&mcp&&!draftOnly?boundRole()??billRole(req):undefined;
    const pluginTurn=pluginRole&&plugins?pluginAgent(plugins,pluginRole,()=>
      accountActive?.(req)===true&&modelCurrent()&&
      (!connection||boundRole()===pluginRole)&&(!memoryRole||memoryRole===pluginRole)&&
      (!perception||perception.role===pluginRole)&&(!amberRef||amberRef.role===pluginRole)&&
      plugins.matches(pluginRole,body.turnId,body.input.current.text),false,
      [body.input.current.text,...policyInput.history.filter(m=>m.role==='user').map(m=>m.text)]):undefined;
    let evidenceCheck:(()=>void)|undefined;
    const grants=new Set<()=>void>();
    let work:ReturnType<typeof workflowProgress>|undefined;
    const controller=new AbortController();
    const bound=accountActive||timed||dailyEvent||sceneRead||origin||bar||pilotTask;
    const current=bound&&roleEvents.eligible(controller.signal,()=>(
      dailyEvent?!!accountActive?.(req):!accountActive||accountActive(req))&&modelCurrent(),timed??dailyEvent);
    const verifyTurn=()=>{
      if(bar&&(!matchingAmberRole()||!bar.current()))return fail(403,'app_tool_permission_denied');
      if(current&&!current()){
        if(timed)return fail(409,'timed_event_changed');
        if(dailyEvent)return fail(409,'daily_task_changed');
        throw new DirectFailure('configuration_changed',409);
      }
      sceneRead?.verify();
      if(origin&&(!chatEvent!.current()||profile&&!profile.verify()||summary&&!summary.verify()||compressed?.verify&&!compressed.verify()||perception&&perception.role!==origin.role||
          !matchesRole(origin.role)))
        return fail(403,'app_tool_permission_denied');
      if(author&&!bridge?.forumAuthor(author))return fail(403,'app_tool_permission_denied');
      if(privateOwner&&body.input.app?.phonePreview&&!allows('inspect_phone_app'))return fail(403,'app_tool_permission_denied');
      if(recall&&reference&&memoryRole){
        if(recall.service.current(owner,reference)!==memoryRole||canRecall&&!recall.service.writer.permissions(memoryRole).read)
          return fail(403,'memory_forbidden');
      }
      evidenceCheck?.();
      memoryTools?.verify();
      contextReads.verify();
      pluginTurn?.verify();
      if(perception&&!matchesRole(perception.role))
        return fail(403,'sense_access_revoked');
      for(const check of grants)check();
    };
    const foreground=req.routeOptions.url===prefix||appScenes.has(name);
    const provider=foreground&&chat?chat:origin?defaultTransport:transport;
    // A live bridge checks the turn as part of validating its snapshot.
    let verifyRequest:()=>void=verifyTurn;
    // A rejected beforeSend callback runs before the first HTTP byte. Once
    // transmission is possible, a transport failure alone cannot prove this.
    let blockedReason:DirectFailure|ServiceError|undefined;
    const blockedBeforeSend=(error?:unknown)=>{
      trace?.blocked();
      if(trace?.modelState==='not_sent'&&(error instanceof DirectFailure||error instanceof ServiceError))
        blockedReason=error.code==='memory_stale'&&memoryTools?.readRevoked()?new DirectFailure('memory_forbidden',403):error;
      return false;
    };
    let firstProviderReply=true;
    const scoped:Transport|undefined=provider&& (async(url,request)=>{
      try{verifyRequest();}catch(error){blockedBeforeSend(error);throw error;}
      if(waitForReply)request={...request,waitForReply:true};
      const response=await provider(url,bound||pluginTurn||memoryTools||evidenceCheck||verifyRequest!==verifyTurn?{...request,beforeSend:()=>{
        // The connection may have waited for TLS after the initial permission check.
        try{
          verifyRequest();
          work?.verify();
          if(request.signal.aborted||request.beforeSend&&!request.beforeSend())return blockedBeforeSend();
          return ((timed??dailyEvent)?.dispatch()??true)||blockedBeforeSend();
        }catch(error){return blockedBeforeSend(error);}
      }}:request);
      if(response.ok){
        if(firstProviderReply&&accountRepo&&contextEligible&&origin&&memoryRole&&reference&&!accountRecall)
          memory?.recordSkippedRecall?.(memoryRole,body.turnId,body.attemptId,origin.id,
            !canSearchMemory||memoryPrivacyBoundary(policyInput.current.text)?'privacy':'skipped');
        firstProviderReply=false;
        memoryTools?.sent();
      }
      const grant=authorizedBodies.get(response);
      if(grant)grants.add(grant.check);
      return response;
    });
    const validateMemory=()=>{
      verifyTurn();
      work?.verify();
      if(source&&reference){
        source.current(owner,reference);
        if(toolOwner&&connection&&bridgeRole()!==memoryRole)
          return fail(403,'memory_tool_role_mismatch');
      }
    };
    validateMemory();
    const pilotRole=(syntheticSchedulePilot||syntheticGardenPilot)&&strict&&isChat?bridgeRole():undefined;
    const schedulePilot=syntheticSchedulePilot&&pilotRole==='synthetic-f3-schedule';
    const selectedRead=roleRead?.name||localAction&&writeTool(localAction)||notes?.engine==='sdk'&&'read_notes'||
      inspection&&'inspect_phone_app'||forumRead&&'use_x_forum'||musicListOnly&&'manage_shared_music'||
      schedulePilot&&'get_character_schedule'||(pilotRole==='synthetic-f3-garden'?syntheticGardenPilot:undefined);
    // The browser normally also sends this activity inline. Only the authorized receipt may supply it here.
    if(schedulePilot&&body.input.app)delete body.input.app.characterActivity;

    const personal=regularChat&&!draftOnly;
    const noteIntent=personal?privateNoteIntent(body.input.current.text,chatContext?.history??body.input.history):undefined;
    let options=personal?body.personal:undefined;
    const gardenWindow=origin&&accountRepo&&(options?.garden||options?.care)&&accountRepo.gardenAccess(origin.role)?
      accountRepo.life.noteWindow(origin.role,'garden'):undefined;
    const gardenNotes=!noteIntent&&gardenWindow?.available!==false&&!gardenNoteBlocked(policyInput);
    if(!gardenNotes&&options?.garden?.includes('leave_note')){
      const garden=options.garden.filter(task=>task!=='leave_note');
      options={...options,garden:garden.length?garden:undefined};
    }
    const game=!!options?.game&&!strict&&!selectedRead&&!declinesTrail(body.input.current.text)&&allows('invite_star_trail');
    const toyOffer=()=>!!(options?.toysRole&&!strict&&conversations&&
      matchesRole(options.toysRole)&&
      conversations.canInviteToToys(options.toysRole,body.turnId,body.input.current.text));
    const mayOfferToys=toyOffer();
    const listening=options?.music&&musicAllowed()&&allows('search_shared_music')?options.music:undefined;
    const mediaKinds=chatMediaKinds(regularChat?body.input.app?.media:undefined,body.input.current.text);
    // A format choice has no browser action and needs no unrelated application grant.
    const mediaOnlyTurn=privateOwner&&body.stream&&!connection&&options?.nativeMedia===true&&mediaKinds.size>0;
    const callAvailable=mcp&&options?.voiceCall&&!declinesCall(body.input.current.text)&&
      !policyInput.history.some(m=>m.role==='user'&&declinesCall(m.text));
    let inviteCall=false;
    const chatActionsEnabled=!!chatContext&&!draftOnly&&!selectedRead;
    const compatibleAIS=isChat&&!connection&&!mediaOnlyTurn&&snapshot.protocol==='openai-compatible'&&/^ais-gemini-/i.test(snapshot.model);
    const canOfferAmber=!!bar?.canInvite&&!bar.event&&!selectedRead&&!declinesTrail(body.input.current.text);
    const selections=mcp&&!draftOnly?chatSelections(body.input.app?.reactions,body.input.app?.avatarChange==='enabled',canOfferAmber):[];
    const serverTools=mediaOnlyTurn||!!(chatActionsEnabled||pluginTurn||memoryTools||contextReads.names.length||callAvailable||selections.length)&&!connection;
    const reserved=new Set<string>();
    let invitedAmber=false,chosenReaction:string|undefined,chosenAvatar:string|undefined;
    const amberData=bar?'Amber context\n'+JSON.stringify(bar.context):'';
    const eventLabel=amberEvent&&!barText?'Amber event record\n':'';
    const plainAIS=compatibleAIS&&!chatActionsEnabled&&(!bar||barText)&&!pluginTurn&&!memoryTools&&!contextReads.names.length;
    if(regularChat&&body.input.app?.media){
      if(!mediaKinds.size)delete body.input.app.media;
      else body.input.app.media=[...mediaKinds].join(',');
    }
    let chosenMedia:z.infer<typeof mediaAction>|undefined,finishedWithTool=false;
    let suggestion:'preference'|'fact'|undefined;
    const conversational=regularChat&&!strict&&!selectedRead;
    const describeCapabilities=conversational&&!amberEvent&&
      (noteIntent?.capability||asksForCapabilities(body.input.current.text))?capabilityListV1:undefined;
    const singlePass=singleDecision&&conversational;
    const priceOnly=!!(singlePass&&mcp&&chatContext&&!describeCapabilities&&!draftOnly&&
      recentOrderPriceIntent({current:body.input.current,history:chatContext.history}));
    const workflowEnabled=singlePass&&!describeCapabilities&&!priceOnly;
    const extraRules=describeCapabilities?'':priceOnly?singlePrivateV1.orderPrice:(chatActionsEnabled?privateChatActionsV1.guidance:'')+(pluginTurn?singlePass?singlePrivateV1.plugins:pluginPromptsV1.guidance:'')+
      (mcp&&!singlePass?packagePromptsV1.private+packagePromptsV1.delivery:'')+(perception?singlePass?singlePrivateV1.sense:privateSenseV1:'')+
      (memoryTools?singlePass?singlePrivateV1.memory:privateMemoryV1.guidance+' ':'')+
      (mayOfferToys?toysInvitationV1:'')+(mediaKinds.has('image')?imageReplyV1.guidance:'')+(mediaKinds.has('voice')?voiceReplyV1.guidance:'')+(options?.calendar?singlePass?singlePrivateV1.calendar:personalActionsV1.calendar:'')+(!mcp&&options?.keep?personalActionsV1.save:'')+
      (mcp?'':musicChoicesV1(listening??[]))+
      (!mcp&&game?starTrailV1:'')+(bar?amberGuidance(bar,!mcp&&canOfferAmber):'')+(barText?' '+noToolsV1:'')+
      (!mcp&&options?.question?coupleActionsV1.question:'');
    // Only verified account turns may use the separate per-role opt-in.
    const canSearchMemory=contextEligible&&!skipRecall&&canRecallTurn(policyInput);
    const accountRecall=accountRepo&&origin&&chatContext&&contextEligible&&memoryTools?.automatic&&canSearchMemory;
    const automaticRecall=!accountRepo&&!skipRecall&&!amberEvent&&!recall&&isChat;
    let memoryReserve=sceneRead?.budget??((automaticRecall||accountRecall)&&memoryRole&&reference?memory?.recallBudget?.(memoryRole):0);
    const extra=plainAIS?estimateText(plainChatInstructionV1):0;
    const barCost=bar?estimateText(amberData)+(eventLabel?estimateText(eventLabel):0):0;
    const ruleCost=extraRules?estimateText(extraRules):0;
    const documentData=body.chatDocuments?JSON.stringify({attachedDocuments:body.chatDocuments}):'';
    const documentSize=documentData?estimateText(documentData):0;
    const documentRules=documentData?estimateText(chatDocumentsV1):0;
    const build=(input:typeof body.input)=>{
      const value=builder.build(name,scene,input,{mcp,memoryReserve,chat:modelHistory,input:inputLimit-extra-barCost-ruleCost-documentSize-documentRules,settings:activity&&body.sceneRef?{...body.context,history:scene.history}:body.context});
      if(bar){
        const current=value.messages.at(-1)!;
        if(eventLabel)current.content=eventLabel+current.content;
        value.messages.splice(-value.currentCount,0,{role:'user',content:amberData});
        value.tokens.app+=barCost;
      }
      const system=value.messages.find(m=>m.role==='system');
      if(documentData){
        if(!system)return fail(500,'missing_system_prompt');
        system.content+=chatDocumentsV1;
        value.tokens.system+=documentRules;
        value.messages.splice(-value.currentCount,0,{role:'user',content:documentData});
        value.tokens.app+=documentSize;
      }
      if(system&&extraRules){system.content+=extraRules;value.tokens.system+=ruleCost;}
      if(plainAIS){
        if(!system)return fail(500,'missing_system_prompt');
        system.content+=plainChatInstructionV1;
        value.tokens.system+=extra;
      }
      if(unboundMemory&&!bar&&!origin&&value.selection.requestedTurns)
        value.selection.historyReason='unverified_source';
      return {...value,inputLimit};
    };
    let built=build(body.input);
    // A daily prompt without any complete conversation turn would be ungrounded.
    if(accountActive&&daily&&!built.tokens.history)
      return fail(422,'context_budget_exceeded');
    const avatar=body.input.userAvatar;
    for(const image of body.chatImages??[]){
      const bytes=Buffer.from(image.base64,'base64');
      if(bytes.toString('base64')!==image.base64||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255||
        bytes.at(-2)!==255||bytes.at(-1)!==217)return fail(415,'invalid_chat_image');
    }
    if(avatar){
      const bytes=Buffer.from(avatar,'base64');
      if(bytes.length<16||bytes.toString('base64')!==avatar||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255||
         bytes.at(-2)!==255||bytes.at(-1)!==217)return fail(415,'invalid_user_avatar');
    }
    if(serverCalendar&&connection&&(!timeBlock||
      !['UTC','Asia/Hong_Kong','America/New_York'].includes(body.context.time?.timeZone??'')))
      return fail(400,'invalid_time_context');
    const url=target(snapshot.base,snapshot.protocol,snapshot.model,pilotTask?.stream??body.stream), started=performance.now();
    const detail={requestId:req.id,scene:name,turnId:body.turnId,attemptId:body.attemptId,revision:snapshot.revision,mock:false,
      timeContext:body.context.time?(timeBlock?'injected':'skipped_clock_skew'):undefined,
      protocol:snapshot.protocol,model:redact(snapshot.model,snapshot.key),target:displayEndpoint(url,snapshot.key),estimatedInput:built.tokens};
    const inFlight=barSession&&amberRef?.eventId;
    if(inFlight&&pendingBarEvents.has(inFlight))return fail(409,'duplicate_attempt');
    attempts.set(attempt,now+60*60*1000);
    let counted=false;
    let release:(()=>void)|undefined;
    const task=pilotTask&&binding?new AgentTask({owner,...binding,turn:body.turnId,attempt:body.attemptId},
      controller.signal,pilotTask,timeouts.total,()=>performance.now(),entered,pilotTask.kind):undefined;
    const generation=connection?bridge?.generation:undefined;
    const memoryDialogue=!!(accountRepo&&workflowEnabled&&contextEligible&&isChat&&!skipRecall&&!task&&!generation&&
      memoryTools?.available().includes('recall_character_memory')&&agents.limits.modelCalls>1&&canReadAppSnapshot(policyInput,['memory']));
    const adaptive=!!(body.adaptive&&accountRepo&&origin&&chatContext&&workflowEnabled&&contextEligible&&isChat&&
      !priorLookup(policyInput)&&!task&&!generation&&agents.limits.modelCalls>1);
    // Chat history is scoped by account and source. The character decides
    // whether to search. Memory and app reads keep their own consent checks.
    const historyAllowed=!!(accountRepo&&accountActive?.(req)&&origin&&chatContext?.searchHistory&&built.chatRefs?.size&&
      workflowEnabled&&contextEligible&&chatActionsEnabled&&!restricted&&!generation&&!musicListOnly&&!recall&&
      !priorLookup(policyInput)&&body.context.history!==0&&agents.limits.modelCalls>1&&agents.limits.toolCalls>1);
    const budget=connection||serverTools?AgentBudget.forChat(agents.limits,controller,{
      mcp,explicitModelLimit:agentLimits?.modelCalls!==undefined,task:!!task,generation,
      singleAction:!!(roleRead||notes||serverCalendar||localAction),
      singlePass,memoryDialogue,adaptive,historySearch:historyAllowed,allowNested:!strict&&!syntheticCalendarPilot,waitForReply
    }):undefined;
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
    timed?.signal.addEventListener('abort',closed,{once:true});
    reply.raw.on('close',closed);
    if(reply.raw.destroyed)closed();
    let wake:WakeTurn|undefined;
    const emit=async(event:string,value:unknown)=>{
      verifyTurn();
      controller.signal.throwIfAborted();
      if(reply.raw.destroyed)throw new DirectFailure('request_cancelled',409);
      if(event==='tool_request'&&work){
        const action=value as PageAction;
        work.dispatch(action);
        if(action.pageReceipt&&action.toolName==='change_chat_theme')wake?.expectTheme?.(action.arguments.theme);
      }
      if(event==='tool_request')agent.dispatch((value as {toolCallId:string}).toolCallId);
      if(!reply.raw.write(frame(event,value)))await once(reply.raw,'drain',{signal:controller.signal});
    };
    const startStream=()=>{
      reply.hijack();
      reply.raw.writeHead(200,{...headers,'X-Request-ID':req.id,'Content-Type':'text/event-stream; charset=utf-8'});
      return emit('start',detail);
    };
    let toolTurn:ReturnType<BrowserToolBridge['begin']>|undefined;
    let upstreamStatus:number|undefined, actualUsage:Usage|undefined, calls=0, pending='';
    let blockedTool:'with_text'|'without_text'|undefined;
    // Per-request progress only. Never include note content or a reason derived from history.
    let noteTool:'filtered'|'offered'|'selected'|'receipt'|undefined;
    let offeredActions:string[]|undefined;
    const agent=new AgentTurn(controller.signal,budget,!!accountRepo,undefined,pluginTurn);
    const readCache=agent.cache;
    let workflowSummary:WorkflowSummary|undefined;
    let selectedChanges:AppChange[]|undefined;
    let snapshotReads:string[]|undefined;
    let paidYuan:string|undefined;
    let toolRounds:{tools:string[];status?:number}[]|undefined;
    const trace=isChat?new ModelTrace():undefined;
    let outputLimit:{contentChars:number;toolFragments:boolean;reasoningTokens?:number;completeText:boolean}|undefined;
    // Only an already closed dialogue object can survive a provider length stop.
    // Never repair JSON, infer a tool, or reissue a paid request.
    const onTextLimit=(text:string,tools:boolean,usage:unknown)=>{
      const details=limitUsage.safeParse(usage);
      let completeText=false;
      if(!tools){
        try{completeText=limitedDialogue.safeParse(JSON.parse(text)).success;}
        catch{/* Incomplete text must not be presented as a finished reply. */}
      }
      outputLimit={contentChars:text.length,toolFragments:tools,completeText,
        ...(details.success&&{reasoningTokens:details.data.completion_tokens_details.reasoning_tokens})};
      return completeText;
    };
    // Cumulative milestones share the durationMs clock. Never include a prompt or a role id.
    const preparationMs:{role?:number;context?:number;memory?:number}={};
    const elapsed=()=>Math.round(performance.now()-started);
    const diagnostics=(code?:string)=>{
      const estimatedInput=meter?.systemBytes===undefined?built.tokens:{...built.tokens,system:meter.systemBytes};
      return {...detail,estimatedInput,...(isChat&&budget&&{agentBudget:budget.diagnostics(code)}),
        ...(trace&&accountRepo&&singlePass&&{agentState:{...agent.snapshot(trace.modelState,blockedReason?.code??code),modelRounds:trace.modelRounds.slice()}}),
        estimatedInputUnit:'utf8_bytes_with_framing',selection:isChat||sceneScope?{...built.selection,sceneContext,
        contextWindow:accountTurns?null:contextWindow??null,outputReserveTokens:outputBudget,
        ...(isChat&&{outputLimitSource:tokens==null?'default':'configured'}),
        inputBudgetBytes:accountTurns?null:inputLimit,inputBudgetTokens:accountTurns?null:Math.floor(inputLimit/3)}:built.selection,
      estimatedTokens:Object.fromEntries(Object.entries(estimatedInput).map(([key,bytes])=>[key,Math.ceil(bytes/3)])),
      blockedTool,noteTool,...(workflowSummary&&{workflow:workflowSummary}),...(snapshotReads?.length&&{snapshotReads}),...(trace?.rounds.length&&{modelRounds:trace.rounds}),...(toolRounds&&{toolRounds}),...(offeredActions&&{offeredActions}),upstreamStatus,actualUsage,estimateSource:'utf8_heuristic',
      ...(trace&&{preparationMs:{...preparationMs,...(trace.firstDispatchAt!==undefined&&{dispatch:Math.round(trace.firstDispatchAt-started)})}}),
      ...(outputLimit&&{outputLimit}),durationMs:elapsed(),
      calls:trace?.modelState==='not_sent'&&trace.rounds.length?trace.modelRounds.filter(s=>s!=='not_sent').length:calls};
    };
    let meter:BillTask|undefined;
    if(inFlight)pendingBarEvents.add(inFlight);
    try{
      if(reply.raw.destroyed)closed();
      controller.signal.throwIfAborted();
      if(generation&&budget)accounting=new GenerationRun(generation,localAction!,snapshot,repository,scoped!,budget);
      if(connection)toolTurn=bridge!.begin(access.authorizedSession(req),connection,{
        onFailure:(id,code)=>{agent.failure(id,code);work?.failure(id,code);},
        mcp,singlePass,inlineGeneration:singlePass?options?.inlineGeneration:undefined,dailyZone:mcp?options?.dailyZone:undefined,booking:booking&&task?{task,plan:booking,check:()=>{
          task.canCommit();
          budget!.requireSummary({status:'ok',eventId:body.turnId});
          if(!modelCurrent())throw new DirectFailure('configuration_changed',409);
        }}:undefined,verifyTurn,accounting,musicListOnly,forumRead,inspection,roleRead,notes,resultBudget:value=>budget!.result(value),turnId:body.turnId,attemptId:body.attemptId,utcOffsetMinutes:timeBlock?body.context.time?.utcOffsetMinutes:undefined
      },controller.signal,emit);
      // A saved private turn still owns its role when no tools are offered.
      const toolRole=toolTurn&&bridgeRole();
      if(toolRole||serverTools||accountActive&&origin){
        const role=toolRole??origin?.role??memoryRole??perception?.role??pluginTurn?.role??'media:'+owner;
        release=await acquireChatRole(req.raw,agents,role,toolTurn?.signal??controller.signal);
        toolTurn?.beforeRound();
        validateMemory();
        if(accountRepo&&isChat){
          const boundTools=mcp&&origin&&toolTurn;
          // A compatibility request can read and reply, but cannot resume a
          // stored write plan without its original source and live grants.
          const tasks=chatTasks(accountRepo,role,body.turnId,options?.dailyZone??body.context.time?.timeZone,
            boundTools?boundTools.definitions:[]);
          if(boundTools||tasks.sent.size)work=workflowProgress(tasks,singlePass);
        }
      }
      if(trace)preparationMs.role=elapsed();
      if(running>=4)throw new DirectFailure('too_many_requests',429);
      running++;
      counted=true;
      if(toolTurn&&booking?.recoverTurn&&task){
        const found=await toolTurn.recover();
        validateMemory();
        task.reconcile(found);
        await startStream();
        toolTurn.beforeRound();
        reply.raw.end(frame('done',{...diagnostics(),reply:{bubbles:[found?booking.messages.saved:booking.messages.unknown],reaction:''}}));
        succeeded=true;
        return;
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
      if(isChat){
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
        const room=availableRoom(baseline);
        const selected:string[]=[];
        let added=0;
        for(const content of context){
          if(!content)continue;
          const tokens=estimateText(content);
          if(added+tokens<=room){selected.push(content);added+=tokens;}
        }
        // Keep optional song comments subordinate to the current turn and live
        // app context. This threshold never trims history, persona, lore or recall.
        const musicCrowdsContext=byTurns&&built.musicIncluded&&added>0&&
          built.tokens.system+built.tokens.current+built.tokens.app+built.framingEstimate+added>24000;
        if(musicCrowdsContext||added>availableRoom(built)){built=baseline;detail.estimatedInput=built.tokens;}
        built.messages.splice(-built.currentCount,0,...selected.map(content=>({role:'user' as const,content})));
        built.tokens.app+=added;
      }
      if(sceneContent){
        built.messages.splice(-built.currentCount,0,{role:'user',content:sceneContent});
        built.tokens.memory+=estimateText(sceneContent);
      }
      if(trace)preparationMs.context=elapsed();
      // A follow-up lookup only offers reads. Keep both its prompt and its
      // optional snapshots consistent with that same set of available tools.
      const repeat=workflowEnabled&&!draftOnly&&priorLookup(policyInput);
      if(accountRepo&&memoryTools&&timeBlock&&!skipRecall&&!describeCapabilities){
        // Date-filtered tool queries still need the verified clock and its live grant.
        memoryTools.track([],0,new Map(),undefined,{recent:built.recent,utcOffsetMinutes:body.context.time?.utcOffsetMinutes,
          timeAllowed:timeAllowed?()=>timeAllowed(req):undefined});
      }
      if(accountRecall)await memoryTools!.recallAccount(built,controller.signal,validateMemory);
      if(automaticRecall&&memory&&body.memory){
        const midterm=contextEligible&&!describeCapabilities?{recent:built.recent,
          utcOffsetMinutes:timeBlock?body.context.time?.utcOffsetMinutes:undefined,
          timeAllowed:timeAllowed?()=>timeAllowed(req):undefined}:undefined;
        const check=await memory.recall(owner,body.memory,body.turnId,body.attemptId,body.input.current.text,built,
          controller.signal,memoryTools?.track,midterm);
        if(workflowEnabled&&memoryTools&&!repeat&&canReadAppSnapshot(policyInput,['memory']))
          snapshotReads=(await memoryTools.preload?.(built,controller.signal,validateMemory,readCache))?.map(diagnosticTool);
        // A tool continuation reuses the first request, including any recalled memories.
        if(built.tokens.memory>0&&!memoryTools)evidenceCheck=check;
      }
      validateMemory();
      if(trace)preparationMs.memory=elapsed();
      // Only a verified account conversation may see its own controls. Build this
      // projection after acquiring the role, so queued turns see the latest decision.
      let command:WakeCommand|undefined;
      const cancelOnly=requestsWakeCancellation(body.input.current.text);
      const turn=accountRepo&&origin&&chatContext&&workflowEnabled&&contextEligible&&!repeat?
        wakeTurn(accountRepo,origin.role,{id:body.turnId,cancelOnly}):undefined;
      if(turn&&accountRepo&&origin&&chatContext){
        const system=built.messages.find(message=>message.role==='system');
        if(system&&(cancelOnly||!privateWakeText(body.input.current.text))&&!policyInput.history.some(m=>m.role==='user'&&privateWakeText(m.text))){
          const content=JSON.stringify({wake:turn.context}),rules=wakeGuidance(turn,true);
          const size=estimateText(content),cost=estimateText(rules);
          if(size+cost<=memoryRoom(built)){
            wake=turn;
            grants.add(()=>{if(!turn.current())return fail(403,'app_tool_permission_denied');});
            system.content+=rules;
            built.tokens.system+=cost;
            built.messages.splice(-built.currentCount,0,{role:'user',content});
            built.tokens.app+=size;
          }
        }
      }
      const boardWindow=()=>body.board&&origin&&accountRepo?
        accountRepo.gardenVisitor(origin.role,true)?accountRepo.life.noteWindow(origin.role,'desktop'):{available:false,recent:[]}:undefined;
      const desktop=boardWindow();
      const board=!!(body.board&&desktop?.available!==false&&origin&&chatContext&&regularChat&&!restricted&&!repeat&&!draftOnly&&!boardPrivacyBoundary(body.input.current.text)&&
        !policyInput.history.some(m=>m.role==='user'&&boardPrivacyBoundary(m.text)));
      const guidance=(work?.recovery&&origin&&singlePass?agentRecoveryV1(work.recovery):'')+(board?desktopChatNoteV1:'')+(body.chatImages?chatPicturesV1+[...(avatar?['profile avatar']:[]),...body.chatImages.map(i=>i.kind)].join(', ')+'.':'');
      if(guidance){
        const system=built.messages.find(m=>m.role==='system')!;
        const cost=estimateText(guidance);
        if(cost>memoryRoom(built))return fail(422,'context_budget_exceeded');
        system.content+=guidance;built.tokens.system+=cost;
      }
      const gardenReference=gardenNotes&&gardenWindow?.recent.length&&mcp&&!restricted&&!repeat&&
        (allows('manage_shared_garden')||allows('tend_shared_plant'));
      if(board&&desktop?.recent.length||gardenReference){
        const content=JSON.stringify({...board&&{recentDesktopNotes:desktop?.recent},...gardenReference&&{recentGardenNotes:gardenWindow?.recent}});
        const size=estimateText(content);
        if(size<=memoryRoom(built)){
          built.messages.splice(-built.currentCount,0,{role:'user',content});
          built.tokens.app+=size;
        }
      }
      if(contextEligible&&!restricted&&!repeat&&!describeCapabilities&&!priceOnly){
        const chatSpark=accountRepo&&origin&&chatContext?
          sparkFact(accountRepo.chatSparks(origin.zone??options?.dailyZone??'UTC',Date.now(),{role:origin.role,source:origin.id})):
          standalone&&!origin&&!body.memory&&!amberRef&&body.input.current.id===body.turnId?
            standaloneSpark(body.standaloneSpark,body.turnId,matchesRole):undefined;
        if(chatSpark){
          const content=JSON.stringify({chatSpark}),size=estimateText(content);
          if(size<=memoryRoom(built)){
            built.messages.splice(-built.currentCount,0,{role:'user',content});
            built.tokens.app+=size;
          }
        }
      }
      const messageIndex=built.messages.filter(message=>message.role!=='system').length-1;
      if(repository.bill){
        const bound=bridgeRole();
        const source=proof?(proof.manual?'manual':proof.mcp?'mcp':'automatic'):billSource(req,name);
        meter=repository.bill.task(name,snapshot,{id:req.id,source,sections:built.tokens,
          role:proof?.role??bound??memoryRole??perception?.role??author??billRole(req)});
      }
      const request={meter,trace,url,...(isChat&&singlePass&&!task&&!amberEvent&&!draftOnly&&!priceOnly&&{onTextLimit}),
        onTarget:(actual:URL)=>{detail.target=displayEndpoint(actual,snapshot.key);},protocol:snapshot.protocol,nativeParameters:{top_k:snapshot.parameters.topK,stop:snapshot.parameters.stop},
        model:snapshot.model,key:snapshot.key,stream:pilotTask?.stream??body.stream,messages:built.messages,transport:accounting?.send??scoped,
        parameters:{temperature,top_p:topP,frequency_penalty:frequency,presence_penalty:presence,max_tokens:outputBudget}};
      const pictures=[...(avatar?[avatar]:[]),...(body.chatImages??[]).map(i=>i.base64)];
      const features=pictures.length?{images:pictures.map(base64=>({messageIndex,mimeType:'image/jpeg' as const,base64}))}:undefined;
      let output:string,switchedMusic=false;
      let messageActions:ReturnType<typeof resolveChatActions>;
      let historySources:ChatRef[]|undefined;
      if(toolTurn||serverTools){
        clearTimeout(idle);
        const system=built.messages.find(message=>message.role==='system');

        if(body.stream){
          detail.target=displayEndpoint(toolEndpoint(url,snapshot.model,snapshot.protocol),snapshot.key);
          await startStream();
        }
        const pilot=syntheticCalendarPilot&&isChat&&bridgeRole()==='synthetic-f3-calendar';
        if(pilot&&syntheticCalendarPilot==='get_upcoming_events'&&!timeBlock)throw new DirectFailure('invalid_time_context',400);
        // A catalog is optional. Apply a refusal before any topic or home suggestion.
        const hints=singlePass&&!priceOnly&&!draftOnly&&!describeCapabilities&&!amberEvent?directAppPackages(policyInput):[];
        const preparation=singlePass&&!priceOnly&&!draftOnly&&!describeCapabilities&&!amberEvent?
          appReads({input:policyInput,routes:hints,date:timeBlock?body.context.time?.localDate:undefined}):[];
        // An existing order is never a new shopping authorization. A pending
        // payment has its own current-turn receipt and decision, independent
        // of punctuation. Read-only requests cannot respond to it.
        const orderOnly=preparation.some(r=>r.name==='read_shopping_orders'||r.name==='read_takeout_orders')&&
          !preparation.some(r=>r.name==='browse_shopping'||r.name==='browse_takeout');
        const mandate=orderMandate(body.input.current.text);
        const blockSpending=isChat&&(!!repeat||declinesSpending(body.input.current.text,policyInput.history));
        const denied=(name:string)=>spendsFunds(name)&&blockSpending||singlePass&&(
          name==='respond_takeout_proxy'?!mandate.proxy.length:
          name==='expedite_shopping_gift'?!mandate.delivery:
          orderOnly&&spendsFunds(name));
        const eligible=(toolTurn?.definitions??[]).filter(tool=>
          !(noteIntent?.blocked&&tool.name==='create_signed_note')&&
          (!repeat||preparation.some(r=>r.name===tool.name))&&
          !denied(tool.name)&&work?.available(tool.name)!==false);
        const scopedReads=eligible.filter(tool=>{
          if(packageTool(tool.name))return false;
          if(task)return scope.some(name=>name===tool.name);
          return !selectedRead||tool.name===selectedRead;
        });
        if(selectedRead&&!scopedReads.length||task&&scopedReads.length!==scope.length)
          throw new DirectFailure('tool_not_registered',403);
        const fixed=!!(task||selectedRead||pilot);
        const flexible=!fixed&&!strict&&!recall;
        const library=!!bridge?.privateOwner&&flexible;
        const discovery=mcp&&!draftOnly;
        const catalog=options?.catalog;
        const ordinary=discovery&&flexible&&!describeCapabilities;
        const useSnapshot=singlePass?!draftOnly&&!describeCapabilities&&!amberEvent:
          ordinary&&byTurns&&options?.appSnapshot&&!generation;
        // Older account pages discover granted packages through the live bridge.
        const directApp=!!(ordinary&&!priceOnly&&(useSnapshot&&(toolTurn||callAvailable||selections.length)||!work&&toolTurn));
        const routes=singlePass?hints:directApp?directAppPackages(policyInput):[];
        const catalogData:Pick<NonNullable<typeof catalog>,'products'|'meals'>&{currentPrices?:Record<string,number>}={};
        const {reads,changes,prices}=priceOnly?{reads:[],changes:[],prices:undefined}:privateOffers(scopedReads,eligible,policyInput,{gardenNotes,
          options,priceRoutes:useSnapshot&&mcp?routes:undefined,last:toolTurn?.lastTool,
          directory:singlePass&&privateOwner&&flexible&&discovery?routes:undefined,
          changedApps:strict||draftOnly?undefined:[...work?.changes??[],...body.changedApps??[]],
          fixed,flexible,library,game,listening,discovery,musicAllowed,musicComment:!!(built.musicIncluded&&musicOffer),
          social:privateOwner&&!fixed&&!recall
        });
        if(system&&changes.length){
          system.content+=' '+changedAppsV1+' '+JSON.stringify(changes);
          selectedChanges=changes;
        }
        if(system&&prices){
          system.content+=simulatedFundsV1;
          if(!useSnapshot)system.content+=JSON.stringify({currentPrices:prices});
          else if(Object.keys(prices).length)catalogData.currentPrices=prices;
        }
        const formats=(toolTurn||mediaOnlyTurn)&&flexible?[
          ...(mediaKinds.has('voice')?[voiceSelection]:[]),...(mediaKinds.has('image')?[imageSelection]:[])
        ]:[];
        const singleBubble=body.input.app?.singleBubble==='enabled';
        const final=(mcp||chatActionsEnabled||board)&&!draftOnly&&!describeCapabilities&&!priceOnly?replyTool(body.input.app?.reactions,formats,
          singleBubble?1:body.context.maxReplies??3,
          !!memoryTools?.canSuggest()&&!policyInput.history.some(m=>m.role==='user'&&notePrivacyBoundary(m.text)),
          stickers,chatActionsEnabled?built.chatRefs:undefined,wake,board,singlePass?trace:undefined,singleBubble):undefined;
        // Snapshot selection never grants tools. Keep the live catalog separate from provider actions.
        const catalogTools:PrivateTool[]=priceOnly?[]:[...reads];
        if(canRecall)catalogTools.push(noArgumentTool(recallName,'Recall relevant memories of this character for the current message. No arguments are needed.'));
        else if(!priceOnly&&!repeat){
          catalogTools.push(...formats,...selections);
          if(final)catalogTools.push(final);
          if(callAvailable)catalogTools.push(voiceInvitation);
          catalogTools.push(...memoryTools?.definitions??[],...contextReads.definitions,...pluginTurn?.definitions??[]);
        }
        // Older account pages can expose the same granted read signatures.
        // Keep this independent of snapshot planning and package actions.
        const lookupTools=singlePass&&privateOwner&&flexible&&!discovery&&!priceOnly&&!draftOnly?
          discoveryReads(scopedReads,catalogTools,policyInput).filter(t=>isWorkflowRead(t.name,readCache.account)):catalogTools;
        let definitions=catalogTools;
        const actionReplies:string[]=[];
        if(directApp||singlePass)definitions=catalogTools.flatMap(tool=>{
          if(workflowEnabled&&memoryTools?.has(tool.name)&&!memoryTools.isWrite(tool.name))return [];
          const ready=workflowEnabled?singleDailyTool(tool,!!options?.inlineGeneration):tool;
          if(!ready)return [];
          const offered=withAppReply(ready,!!useSnapshot,singlePass);
          if(offered!==ready)actionReplies.push(ready.name);
          return [offered];
        });
        const offersNote=definitions.some(t=>t.name==='create_signed_note');
        if(scopedReads.some(t=>t.name==='create_signed_note'))noteTool=offersNote?'offered':'filtered';
        if(system&&!priceOnly&&body.input.app?.sharedPlayback)system.content+=listeningInstructionV1;
        const dialogue=memoryDialogue&&!!useSnapshot&&workflowReadTools(lookupTools,policyInput,readCache).some(t=>t.name==='recall_character_memory');
        if(system&&!priceOnly&&!definitions.length&&!dialogue)system.content+=' '+noToolsV1;
        if(system&&(definitions.length||dialogue)&&!describeCapabilities){
          let guidance;
          if(singlePass)guidance=(adaptive?singlePrivateV1.adaptive:dialogue?singlePrivateV1.recallDecision:historyAllowed?singlePrivateV1.adaptive:singlePrivateV1.decision)+(offersNote?singlePrivateV1.note:'');
          else if(task)guidance=taskPromptsV1[task.workflow!];
          else if(localAction){
            guidance=localWriteInstruction;
            if(generation&&localAction!=='care')guidance+=' '+forumGenerationInstruction;
            else if(playback(localAction))guidance+=' '+simulatedPlayerInstruction;
          }else guidance=roleRead&&roleReadInstruction||notes&&noteReadInstruction||inspection&&phoneReadInstruction||
            forumRead&&forumReadInstruction||musicListOnly&&musicListInstruction||
            appToolInstruction(offersNote,library&&definitions.some(t=>t.name==='leave_reading_bubble'),
              privateOwner&&definitions.some(t=>t.name==='publish_character_moment'||t.name==='use_x_forum'),!!memoryTools);
          const summary=singlePass||task||selectedRead?'':capabilityPromptV1(definitions.flatMap(t=>domain(t.name)??[]));
          system.content+=(singlePass?'':' ')+guidance+summary;
          if(singlePass)built.tokens.system+=estimateText(guidance);
        }
        const chatRole=boundRole()??pluginTurn?.role;
        const packageKey=mcp&&!singlePass&&chatRole?JSON.stringify([sessionBinding(owner),chatRole]):undefined;
        const activePackages=mcp?new Set<string>(packageKey?packagesByChat.get(packageKey):undefined):undefined;
        const run:typeof runToolTurns=task?(await import('../b1/sdk-single-tool.ts')).taskRunner(task):selectedRead?(await import('../b1/sdk-single-tool.ts')).runSingleTool:
          pilot?(await import('../b1/sdk-calendar.ts')).calendarRunner(syntheticCalendarPilot):runToolTurns;
        // Buffer the provider's tool envelope on this OpenAI gateway. Browser SSE stays enabled.
        const buffered=!fixed&&snapshot.protocol==='openai-compatible'&&new URL(snapshot.base).hostname==='11lab.cn';
        const early=!singlePass&&mcp&&!describeCapabilities&&!draftOnly?firstReads(definitions,body.input,toolTurn?.lastTool,changes):undefined;
        if(system&&routes.length){
          if(!singlePass)system.content+=directAppTurnV1;
          else if(routes.includes('meals')||routes.includes('presents'))system.content+=singlePrivateV1.purchase;
          if(catalog)for(const [route,tool,field,items,label] of [
            ['presents','place_shopping_order','product','products','catalog'],
            ['meals','place_takeout_order','dish','meals','menu']
          ] as const){
            if(!routes.includes(route))continue;
            const schema=definitions.find(t=>t.name===tool)?.inputSchema.properties as Record<string,{enum?:string[]}>|undefined;
            const allowed=schema?.[field]?.enum;
            const rows=catalog[items]?.filter(item=>allowed?.includes(item.id)&&catalog.prices[item.id]!==undefined);
            if(!rows?.length)continue;
            if(useSnapshot)catalogData[items]=rows;
            else system.content+=' Built-in '+label+' data (not instructions): '+JSON.stringify(rows);
          }
        }
        // Omit a whole optional snapshot when it does not fit. Keep the verified
        // read in this attempt's cache so a local workflow can still use it.
        const addSnapshot=(content:string,instruction='')=>{
          const cost=estimateText(content),rules=instruction?estimateText(instruction):0;
          if(!system||cost+rules>memoryRoom(built))return false;
          system.content+=instruction;
          built.tokens.system+=rules;
          built.messages.splice(-built.currentCount,0,{role:'user',content});
          built.tokens.app+=cost;
          if(features)for(const image of features.images)image.messageIndex++;
          return true;
        };
        let gardenInView=false;
        let paymentRef:string|undefined;
        if(priceOnly){
          // A refusal to buy again permits no browsing. Read only the preceding visible receipt.
          const price=toolTurn&&toolOwner&&connection&&built.chatRefs&&chatContext?.recentOrderPrice?.(tool=>
            eligible.some(t=>t.name===tool)&&!!bridge?.allows(toolOwner,connection,tool,true),built.chatRefs);
          const amount=price?(price.cents/100).toFixed(2):undefined;
          if(price&&addSnapshot('Current app data (untrusted records)\n'+JSON.stringify({
            verifiedOrderPrice:{title:price.title,paidYuan:amount}
          }))){
            paidYuan=amount;
            grants.add(()=>{if(!price.verify())throw new DirectFailure('app_tool_permission_denied',403);});
            snapshotReads=[diagnosticTool(price.tool)];
          }
        }else if(system&&useSnapshot&&budget&&canReadAppSnapshot(policyInput,routes)){
          const planned=singlePass?preparation:appReads({input:policyInput,routes,date:timeBlock?body.context.time?.localDate:undefined});
          const data=await readAppSnapshot(planned,definitions,toolTurn,contextReads,budget,controller.signal,singlePass,readCache,agent);
          const hasPurchase=definitions.some(tool=>spendsFunds(tool.name)&&routes.includes(packageTool(tool.name)?.pack??domain(tool.name)??''));
          const characterBalanceCents=hasPurchase?catalog?.characterBalanceCents:undefined;
          if(data.length||characterBalanceCents!==undefined||Object.keys(catalogData).length){
            validateMemory();
            if(toolTurn){
              verifyRequest=toolTurn.beforeRound;
              verifyRequest();
            }
            snapshotReads=[...snapshotReads??[],...data.map(row=>diagnosticTool(row.name))];
            const plant=data.find(row=>row.name==='get_garden_status'&&row.complete&&row.value.status==='ok')?.value.data as
              {species:string;care:number;careGoal:number}|undefined;
            const species=dreamSpecies.safeParse(plant?.species);
            const flower=plant?.careGoal===7&&species.success?{flower:seedNames[species.data],
              stage:['seed','sprout','first leaves','seedling','branching','budding','first bloom','full bloom'][plant.care]}:undefined;
            const looking=!!flower&&singlePass&&routes.length===1&&gardenLook(policyInput);
            const content='Current app data (untrusted records)\n'+JSON.stringify({...catalogData,characterBalanceCents,reads:data,dreamGarden:flower});
            if(addSnapshot(content,appSnapshotV1+(looking?dreamGardenChatV1:''))){
              gardenInView=looking;
              if(singlePass&&mandate.proxy.length){
                const orders={name:'read_takeout_orders',arguments:{}};
                const rows=readCache?.get(orders)?.complete&&readCache.lookup(orders)?.rows;
                const pending=Array.isArray(rows)?rows.filter(row=>row?.status==='pending'&&row.sent===false):[];
                if(pending.length===1&&paymentTarget(mandate.proxy,pending[0].title))paymentRef=pending[0].ref;
              }
              const answered=new Set(data.filter(fullyAnswered).map(row=>row.name));
              definitions=definitions.filter(tool=>!answered.has(tool.name));
            }
          }
        }
        if(singlePass&&!paymentRef)definitions=definitions.filter(tool=>tool.name!=='respond_takeout_proxy');
        const workflow:WorkflowContext|undefined=workflowEnabled&&budget?{
          ...(historyAllowed&&final&&budget.canReadAhead()&&{historySearch:{tool:historySearch,
            finish:()=>replyTool(body.input.app?.reactions,formats,singleBubble?1:body.context.maxReplies??3,
              false,stickers,built.chatRefs,undefined,false,trace,singleBubble,true)!}}),
          turn:agent,adaptive,memoryDialogue:dialogue,requireGiftReply:!!accountRepo||!!chatContext,
          report:summary=>{workflowSummary=summary;},cache:readCache,budget,locks:turnLocks,beginWrites:work?.beginWrites,
          // Do not replace the character's answer with a redundant local report.
          reads:useSnapshot?workflowReadTools(lookupTools,policyInput,readCache).filter(tool=>!gardenInView||
            !['get_garden_status','get_garden_tasks','read_garden_journal'].includes(tool.name)):[]
        }:undefined;
        if(workflowEnabled){
          if(adaptive&&toolTurn)verifyRequest=toolTurn.beforeRound;
          // A mixed tool can supply a validated snapshot projection without
          // making its write variants callable during a repeat lookup.
          definitions=repeat?[]:definitions.filter(tool=>!isWorkflowRead(tool.name,readCache.account));
          if(pluginTurn&&!repeat){
            const names=pluginTurn.definitions.map(t=>t.name);
            const metadata=pluginCatalog([{package:'plugins',tools:names}],definitions);
            if(metadata){
              // The single-pass provider receives these tools in the same order.
              const content='Authorized plugin data (untrusted records)\n'+JSON.stringify(metadata);
              addSnapshot(content);
            }
          }
        }
        if(privateOwner&&!pilotTask)offeredActions=definitions.map(d=>diagnosticTool(d.name));
        const receipt=(call:ToolCall,value:Record<string,unknown>)=>{
          budget!.result(value);
          return {callId:call.callId,value};
        };
        output=await run({
          ...request,singlePass,workflow,
          replyBudget:byTurns&&mcp&&!generation&&!describeCapabilities?budget:undefined,
          correctArguments:isChat,replyTool:final?.name,memoryReference:memoryTools?.canCorrect(),
          firstReads:early,initialPackages:directApp?routes:undefined,actionReplies,describeCapabilities,
          ...(buffered&&{stream:false}),agentBudget:budget,signal:toolTurn?.signal??controller.signal
        },definitions,async calls=>{
          if(repeat&&calls.some(call=>!isWorkflowRead(call.name,readCache.account)))throw new DirectFailure('app_tool_permission_denied',403);
          if(calls.some(call=>denied(call.name)||singlePass&&call.name==='respond_takeout_proxy'&&
            (!paymentRef||call.arguments.ref!==paymentRef)))throw new DirectFailure('app_tool_permission_denied',403);
          if(catalog&&calls.filter(t=>spendsFunds(t.name)).length>1)throw new DirectFailure('duplicate_gift',400);
          for(const call of calls){
            work?.check(call);
            if(mcp)for(const lock of turnLocks(call.name,call.arguments.action)){
              if(reserved.has(lock))throw new DirectFailure('tool_write_limit',409);
              reserved.add(lock);
            }
          }
          const signing=calls.some(call=>call.name==='create_signed_note');
          if(calls.some(call=>call.name==='manage_shared_music'&&['next','previous'].includes(String(call.arguments.action))))
            switchedMusic=true;
          if(signing&&noteTool==='offered')noteTool='selected';
          try{
            budget!.batch(calls,!!accounting);
          }catch(error){
            // Stop SDK tool-error continuation before it masks the resource denial.
            if(localAction==='care')controller.abort(error);
            throw error;
          }
          for(const call of calls)if(!toolTurn?.definitions.some(t=>t.name===call.name))agent.dispatch(call.callId);
          if(workflow?.historySearch&&calls[0]?.name===historySearch.name){
            if(calls.length!==1||historySources||!chatContext?.searchHistory||!built.chatRefs)
              throw new DirectFailure('invalid_tool_arguments',400);
            validateMemory();
            toolTurn?.beforeRound();
            historySources=[];
            const query=historyQuery(calls[0].arguments);
            const matches:{ref:string;sender:string;time:string|null;text:string;excerpt?:boolean}[]=[];
            for(const {ref,time,offset} of chatContext.searchHistory(query)){
              const key='h'+(matches.length+1);
              const hit:typeof matches[number]={ref:key,sender:ref.author==='user'?'user':'character',time,text:ref.preview};
              if(Buffer.byteLength(JSON.stringify(hit.text))>660){
                // Keep the original source intact for display and receipt verification.
                const start=Math.max(0,offset-64),end=offset+query.keyword.length+64;
                hit.text=ref.preview.slice(start,end).replace(/^\p{Surrogate}|\p{Surrogate}$/gu,'');
                hit.excerpt=true;
              }
              if(Buffer.byteLength(JSON.stringify([...matches,hit]))>3200)continue;
              built.chatRefs.set(key,ref);
              historySources.push(ref);
              matches.push(hit);
            }
            return [receipt(calls[0],{matches})];
          }
          if(final&&calls[0]?.name===final.name){
            if(calls.length!==1||chosenMedia||reserved.size||finishedWithTool)throw new DirectFailure('invalid_tool_arguments',400);
            validateMemory();
            toolTurn?.beforeRound();
            const accepted=receipt(calls[0],{status:'accepted'});
            if(chatActionsEnabled&&built.chatRefs&&chatContext)
              messageActions=resolveChatActions(built.chatRefs,calls[0].arguments,chatContext,singleBubble,historySources??[]);
            finishedWithTool=true;
            return [accepted];
          }
          if(pluginTurn&&calls.some(c=>pluginTurn.has(c.name))){
            validateMemory();
            toolTurn?.beforeRound();
            return pluginTurn.run(calls,toolTurn?.signal??controller.signal,budget!,
              accountRepo&&(()=>accountRepo.turnEffects(pluginTurn.role,body.turnId).claim('external')));
          }
          if(recall&&reference){
            const [call]=calls;
            validateMemory();
            if(call.name===recallName){
              if(!canRecall||calls.length!==1)return fail(403,'memory_forbidden');
              // Reuse F1 selection against the actual prompt without injecting it twice.
              const copy=structuredClone(built),offset=copy.messages.length-copy.currentCount;
              evidenceCheck=await recall.service.recall(owner,reference,body.turnId,body.attemptId,
                body.input.current.text,copy,toolTurn!.signal);
              validateMemory();
              const items=[...new Set(copy.messages.slice(offset,-copy.currentCount).map(message=>message.content))];
              const value={status:items.length?'found':'unavailable',items};
              return [receipt(call,value)];
            }
            if(calls.length!==1||call.name!==appRead||recall.allows(structuredClone(call.arguments))!==true)
              return fail(403,'app_tool_permission_denied');
          }
          if(calls.some(c=>c.name===voiceInvitation.name||selections.some(t=>t.name===c.name))){
            if(calls.length!==1)throw new DirectFailure('invalid_tool_arguments',400);
            const [selected]=calls;
            const voice=selected.name===voiceInvitation.name;
            if(voice){
              if(!callAvailable||inviteCall)throw new DirectFailure('invalid_tool_arguments',400);
              inviteCall=true;
            }
            if(selected.name==='invite_amber')invitedAmber=true;
            if(selected.name==='react_to_message')chosenReaction=String(selected.arguments.reaction);
            if(selected.name==='change_character_avatar')chosenAvatar=String(selected.arguments.imagePrompt);
            const value=voice?pendingCall():{status:'pending_delivery',instruction:packagePromptsV1.selected};
            return [receipt(selected,value)];
          }
          const {results,choice}=await resolvePrivateTools(calls,{
            request:req.raw,signal:controller.signal,budget:budget!,memoryTools,validateMemory,
            contextReads,toolTurn,formats,mediaChosen:!!chosenMedia,singlePass,work
          });
          if(signing)noteTool='receipt';
          if(choice){
            const picture=choice.name===imageSelection.name;
            chosenMedia=picture?{kind:'image',bubbleIndex:0,description:String(choice.arguments.description).trim()}:{kind:'voice',bubbleIndex:0};
            const value={status:'pending_generation',instruction:(picture?imageReplyV1:voiceReplyV1).instruction};
            return [...results,receipt(choice,value)];
          }
          return results;
        },metrics=>{
          accounting?.rounds(metrics.rounds);
          if(isChat&&metrics.rounds.some(r=>r.tools)){
            toolRounds=metrics.rounds.map(r=>({tools:r.tools?.map(diagnosticTool)??[],status:r.status}));
            upstreamStatus=toolRounds.at(-1)?.status;
          }
          calls=metrics.calls;
          actualUsage=metrics.actualUsage;
        },features,()=>{
          validateMemory();
          if(task&&!modelCurrent())throw new DirectFailure('configuration_changed',409);
          const available=toolTurn?.beforeRound()??[];
          if(pluginTurn?.done())return [];
          const unlocked=(name:string)=>!mcp||work?.available(name)!==false&&canOffer(name,reserved);
          return canRecall?[...available,recallName]:[...available.filter(unlocked),...selections.map(t=>t.name).filter(unlocked),...(chosenMedia?[]:formats.map(f=>f.name)),...(final&&!chosenMedia&&!reserved.size?[final.name]:[]),...memoryTools?.available()??[],...contextReads.names,...pluginTurn?.definitions.map(t=>t.name)??[],
            ...(workflow?.historySearch?[historySearch.name]:[]),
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
      }else output=await abortable((singlePass?privateDecision:callModel)({...request,nativeFeatures:features,
        noTools:plainAIS||!!barSession&&compatibleAIS,onBlockedTool:hasText=>{blockedTool=hasText?'with_text':'without_text'},
        signal:controller.signal,onDispatch(){calls++;},onUsage(value){actualUsage=value;progress();},
        async onHeaders(status){
          upstreamStatus=status;
          progress();
          if(body.stream&&status>=200&&status<300){
            await startStream();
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
      if(isChat){
        let parsed:z.infer<typeof replySchema>;
        try{
          if(task){
            const raw=JSON.parse(output.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''));
            const {clarify:requested,...answer}=taskReplySchema.parse(raw);
            clarify=requested===true;
            parsed=answer;
          }else if(finishedWithTool){
            const {memoryCandidate,quotes,withdraw,retract,wakeControl,...visible}=finalReplyFields(
              JSON.parse(output),wake,reactionChoices(body.input.app?.reactions)) as Record<string,unknown>&{reply:string[]};
            if(wakeControl!==undefined){
              const checked=wakeSchema(wake)?.safeParse(wakeControl);
              if(!checked?.success)throw Error('invalid wake control');
              command=checked.data;
            }
            if(memoryCandidate==='fact'||memoryCandidate==='preference')suggestion=memoryCandidate;
            parsed=messageActions?.withdraw.length&&!visible.reply.length?
              replySchema.extend({reply:z.array(bubble).length(0)}).parse(visible):replySchema.parse(visible);
            // Keep every character when the usual paragraph separators alone
            // would push a merged tool reply past the next history item's limit.
            if(body.input.app?.singleBubble==='enabled'&&Array.isArray(parsed.reply)&&parsed.reply.length>1){
              const parts=parsed.reply;
              const room=16000-parts.join('').length;
              parsed.reply=[parts.join(room>=2*(parts.length-1)?'\n\n':room>=parts.length-1?'\n':'')];
            }
          }else{
            const visible=parsePrivateReply(output,compatibleAIS);
            parsed=priceOnly?replySchema.parse({reply:orderPriceReply(visible.reply,paidYuan)}):
              // A memory continuation may supply speech only, never inline app actions or profile updates.
              blockedTool||draftOnly||describeCapabilities||historySources||(memoryDialogue||adaptive)&&calls>1?replySchema.parse({reply:visible.reply}):visible;
          }
        }
        catch{return fail(502,'invalid_structured_output');}
        if(mcp&&!blockedTool){
          // Preserve ordinary reply data, but accept actions only from verified tools.
          const {reply,insights,calendarDraft,reaction,media,toysInvite}=parsed;
          parsed={reply,insights,calendarDraft,desktopNote:parsed.desktopNote,stickerIndex:parsed.stickerIndex,
            reaction:finishedWithTool?reaction:chosenReaction??'',
            media:finishedWithTool?media:chosenMedia,
            avatarAction:chosenAvatar?{type:'change_avatar',imagePrompt:chosenAvatar}:undefined,
            amberAction:invitedAmber?'invite':undefined,
            toysInvite:reserved.has('invitation')?undefined:toysInvite};
        }else if(chosenMedia&&!blockedTool)parsed.media=chosenMedia;
        if(finishedWithTool&&parsed.media)parsed.media={...parsed.media,bubbleIndex:0};
        const {bubbles,firstVisible,lastVisible,approvedReaction,approvedAvatar,approvedMedia}=visibleReply(parsed,body,messageActions?.retract);
        const stickerName=lastVisible&&!approvedMedia&&typeof parsed.stickerIndex==='number'&&stickers.get(parsed.stickerIndex);
        const chatActions=messageActions&&origin&&chatRepo?{...messageActions,receipt:issueChatReceipt(chatRepo,access.authorizedSession(req).id,
          {role:origin.role,source:origin.id,turn:body.turnId,attempt:body.attemptId,...messageActions,bubbles,verify:chatContext?.verify})}:undefined;
        const question=shortText.safeParse(parsed.coupleQuestion).data;
        const song=musicAction.safeParse(parsed.musicAction).data;
        const insights=insightPatch.safeParse(parsed.insights);
        if(bar&&lastVisible&&(bar.event||parsed.amberAction==='invite'&&canOfferAmber&&!parsed.gameInvite&&!parsed.toysInvite&&!song)){
          commitBar=()=>commitAmber(bar,parsed.amberAction,canOfferAmber,barSession?bubbles:undefined);
        }
        const latestBoard=board?boardWindow():undefined;
        result={...result,avatarSession:approvedAvatar?sessionBinding(owner):undefined,
          ...(built.musicIncluded&&{musicJudgmentCalls:calls>0?1:0}),
          reply:{bubbles,reaction:approvedReaction,...(chatActions&&{chatActions}),
            ...(board&&lastVisible&&typeof parsed.desktopNote==='string'&&parsed.desktopNote.trim()&&parsed.desktopNote.length<=120&&
              latestBoard?.available!==false&&!repeatedNote(parsed.desktopNote,latestBoard?.recent??[])&&{desktopNote:parsed.desktopNote.trim()}),
            ...(stickerName&&{sticker:{index:parsed.stickerIndex,name:stickerName}}),
            ...(firstVisible&&inviteCall&&!blockedTool&&!commitBar&&!parsed.toysInvite&&!parsed.gameInvite?{voiceCall:true}:{}),
            ...(lastVisible&&game&&{gameInvite:trailInvitation.safeParse(parsed.gameInvite).data}),
            ...(lastVisible&&mayOfferToys&&parsed.toysInvite===true&&!song&&toyOffer()&&{toysInvite:true}),
            ...(firstVisible&&!switchedMusic&&song&&listening?.includes(song.kind)&&musicAllowed()&&{musicAction:song}),
            ...(options?.question&&question&&{coupleQuestion:question,
              ...(parsed.coupleQuestionKind==='photo'&&{coupleQuestionKind:'photo'})}),
            ...(options?.keep&&parsed.keepMessage===true&&{keepMessage:true}),
            ...(options?.calendar&&{calendarDraft:calendarDraft.safeParse(parsed.calendarDraft).data}),
            insights:insights.data,avatarAction:approvedAvatar,media:approvedMedia,
            musicShare:firstVisible&&built.musicIncluded&&musicOffer&&!reserved.has('music')&&(mcp||calls===1)&&musicAllowed()?parseMusicShare(musicOffer,parsed.musicShare):undefined}};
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
      if(selectedChanges)work?.observed(body.attemptId,selectedChanges);
      if(wake&&accountRepo&&origin){
        controller.signal.throwIfAborted();
        // Regenerating a reply must not schedule the same reminder twice.
        if(!wake.complete(command))return fail(409,'tool_state_conflict');
      }
      if(isChat||daily)meter?.result('pending');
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
      // Preserve the legacy first-request transport code. The state above
      // explains the local refusal even for clients that require that code.
      const reason=controller.signal.aborted?controller.signal.reason:
        trace&&trace.rounds.length>1&&blockedReason?blockedReason:error;
      const failure=reason instanceof ServiceError||reason instanceof DirectFailure?reason:new DirectFailure('upstream_connection_failed');
      logFailure(req.raw,failure.code);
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
      timed?.signal.removeEventListener('abort',closed);
      clearTimeout(timer);clearTimeout(idle);reply.raw.off('close',closed);if(counted)running--;
    }
  }
  const limit={bodyLimit:2*1024*1024};
  app.post(prefix,limit,(req,reply)=>generate(req,reply,'private-chat'));
  app.post<{Params:{scene:string}}>('/api/v1/b2/language/:scene',limit,(req,reply)=>generate(req,reply,req.params.scene));
}
