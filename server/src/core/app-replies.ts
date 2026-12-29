import {singlePrivateV1,actionReplyDescriptionV1,cardReplyDescriptionV1} from '../prompts.ts';
import type {runToolTurns,ToolCall} from '../b1/tool-turns.ts';
import {language,renderActionResult,renderReadResult} from './app-result-view.ts';
import {isForumRead} from './app-tool-policy.ts';
export {renderReadResult};

// Only operations with a definitive, validated completion receipt can finish a turn.
// Reads, invitations, media generation and external plugins require their own result handling.
const directReplyActions=new Set([
  'place_shopping_order','send_shopping_gift','expedite_shopping_gift',
  'place_takeout_order','send_takeout_gift','respond_takeout_proxy','give_user_simulated_money',
  'tend_shared_plant','manage_shared_garden','comment_garden_harvest','couple_question','keep_message',
  'create_calendar_event','create_signed_note','append_shared_note','edit_signed_note','set_signed_note_star',
  'publish_character_moment','draft_user_moment','draft_user_reply','change_chat_theme','leave_reading_bubble',
  'generate_character_schedule','generate_character_diary','song_like'
]);

// The invitation or attachment travels with the text. A prepared card never
// confirms acceptance, playback, or delivery to the other person.
const cardTools=new Set(['invite_star_trail','invite_amber','start_voice_call','listen_invite',
  'song_share','song_comment','share_music_comment','react_to_message']);
export const giftActions=new Set(['place_shopping_order','send_shopping_gift','expedite_shopping_gift',
  'place_takeout_order','send_takeout_gift']);
export const replyField=(name:string)=>cardTools.has(name)?'replyWithCard':'replyAfterSuccess';
type Tool=Parameters<typeof runToolTurns>[1][number];
type Schema={required?:string[];properties?:{action?:{const?:string;enum?:string[]}}&Record<string,unknown>;anyOf?:Schema[];oneOf?:Schema[]};
const music=new Set(['next','previous','add','create','replace']);
const forum=new Set(['publish','reply','repost','like','vote','follow','profile','share','delete_own','configure_feed']);

const memoryStatuses:Record<string,readonly string[]>={
  remember_character_memory:['saved','unchanged'],write_character_letter:['saved','unchanged'],
  update_character_memory:['updated','unchanged'],anchor_character_memory:['anchored','released','unchanged'],
  delete_memory:['pending_review'],move_memory:['pending_review'],link_memories:['pending_review'],update_memory_link:['pending_review'],
  delete_memory_link:['pending_review'],update_user_profile:['pending_review'],
  forget_character_memory:['forgotten']
};

export function verifiedReply(name:string,args:Record<string,unknown>,receipt:Record<string,unknown>|undefined){
  if(!receipt)return false;
  if(Object.hasOwn(memoryStatuses,name))return memoryStatuses[name]!.includes(String(receipt.status));
  if(name==='select_image_reply'||name==='select_voice_reply')return receipt.status==='pending_generation';
  if(name==='change_character_avatar')return receipt.status==='pending_delivery';
  if(name==='generate_character_diary'||name==='generate_character_schedule')
    return receipt.status==='saved'&&typeof args.day==='string'&&receipt.day===args.day;
  if(replyField(name)==='replyWithCard')return receipt.status===(name==='invite_star_trail'?'ready':'pending_delivery');
  if(name==='use_x_forum'&&args.action==='refresh')
    return receipt.status==='ok'&&Array.isArray(receipt.posts)&&receipt.posts.length>0;
  if(name==='manage_shared_music'&&args.action==='list')
    return receipt.status==='ok'&&Array.isArray(receipt.queue)&&Array.isArray(receipt.playlist);
  if(name==='use_x_forum'&&isForumRead(String(args.action)))
    return receipt.status==='ok'&&Array.isArray(receipt.posts);
  if(name==='manage_shared_music'&&args.action==='create'&&args.queueIndex!==undefined&&receipt.count!==1)return false;
  const write=directReplyActions.has(name)||name==='use_x_forum'&&forum.has(String(args.action))||
    name==='manage_shared_music'&&music.has(String(args.action));
  return write&&receipt.status==='ok'&&(args.deliverNow!==true||receipt.delivered===true);
}

// A result may be shown locally but never sent back to the language provider.
export function receiptReply(calls:readonly ToolCall[],results:Map<string,Record<string,unknown>>,
  proposed:string|undefined,current:string,workflow=false){
  const t=language(proposed??current);
  const failure=t('这次操作没能确认成功。','I could not confirm that the action succeeded. Please check the app.');
  if(!calls.length)return failure;
  const displayed:string[]=[];
  let hasReads=false;
  for(const {name,callId,arguments:args} of calls){
    const value=results.get(callId);
    if(!value)return failure;
    const read=renderReadResult(name,value,current,args);
    if(read!==undefined){
      hasReads=true;
      displayed.push(read);
      continue;
    }
    if(!verifiedReply(name,args,value))return failure;
    const line=renderActionResult(name,value,current,args);
    if(line)displayed.push(line);
  }
  if(calls.some(c=>results.get(c.callId)?.status==='pending_review'))return displayed.join('\n')||failure;
  if(proposed&&!hasReads)return proposed;
  if(workflow||hasReads)return displayed.join('\n')||failure;
  // Retain the original acknowledgment for clients using the legacy action contract.
  return t('已处理。','Done.');
}

export function withAppReply(tool:Tool,expanded:boolean,single=false):Tool{
  const {name}=tool;
  const actions=name==='manage_shared_music'?music:name==='use_x_forum'?(single?new Set([...forum,'refresh']):forum):undefined;
  const card=cardTools.has(name);
  const local=single&&(Object.hasOwn(memoryStatuses,name)||['change_character_avatar','select_image_reply','select_voice_reply'].includes(name));
  if(!local&&!directReplyActions.has(name)&&!(expanded&&(card||actions)))return tool;
  const field=replyField(name);
  const description=single&&!card?singlePrivateV1.receipt:card?cardReplyDescriptionV1:actionReplyDescriptionV1;
  const inputSchema=structuredClone(tool.inputSchema);
  const schema=inputSchema as Schema;
  let added=false;
  for(const branch of schema.anyOf??schema.oneOf??[schema]){
    const {properties}=branch;
    if(!properties)continue;
    const action=properties.action;
    if(actions&&!actions.has(action?.const??'')&&!action?.enum?.some(value=>actions.has(value)))continue;
    properties[field]={type:'string',minLength:1,maxLength:16000,description};
    if(single&&giftActions.has(name))(branch.required??=[]).push(field);
    added=true;
  }
  if(!added)return tool;
  return {...tool,inputSchema,validateArguments(value:unknown){
    if(!value||typeof value!=='object'||Array.isArray(value))return false;
    const {[field]:reply,...args}=value as Record<string,unknown>;
    if(reply!==undefined&&(typeof reply!=='string'||!reply.trim()||reply.length>16000||
      args.generateNote===true||!single&&args.imageDescription!==undefined||actions&&!actions.has(String(args.action))))return false;
    return tool.validateArguments(args);
  }};
}
