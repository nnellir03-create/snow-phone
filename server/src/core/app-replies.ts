import {actionReplyDescriptionV1,cardReplyDescriptionV1} from '../prompts.ts';
import type {runToolTurns} from '../b1/tool-turns.ts';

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
export const replyField=(name:string)=>cardTools.has(name)?'replyWithCard':'replyAfterSuccess';
type Tool=Parameters<typeof runToolTurns>[1][number];
type Schema={properties?:{action?:{const?:string;enum?:string[]}}&Record<string,unknown>;anyOf?:Schema[];oneOf?:Schema[]};
const music=new Set(['next','previous','add','create','replace']);
const forum=new Set(['publish','reply','repost','like','vote','follow','profile','share','delete_own','configure_feed']);

export function withAppReply(tool:Tool,expanded:boolean):Tool{
  const {name}=tool;
  const actions=name==='manage_shared_music'?music:name==='use_x_forum'?forum:undefined;
  const card=cardTools.has(name);
  if(!directReplyActions.has(name)&&!(expanded&&(card||actions)))return tool;
  const field=replyField(name);
  const description=card?cardReplyDescriptionV1:actionReplyDescriptionV1;
  const inputSchema=structuredClone(tool.inputSchema);
  const schema=inputSchema as Schema;
  let added=false;
  for(const {properties} of schema.anyOf??schema.oneOf??[schema]){
    if(!properties)continue;
    const action=properties.action;
    if(actions&&!actions.has(action?.const??'')&&!action?.enum?.some(value=>actions.has(value)))continue;
    properties[field]={type:'string',minLength:1,maxLength:16000,description};
    added=true;
  }
  if(!added)return tool;
  return {...tool,inputSchema,description:tool.description+' '+description,validateArguments(value:unknown){
    if(!value||typeof value!=='object'||Array.isArray(value))return false;
    const {[field]:reply,...args}=value as Record<string,unknown>;
    if(reply!==undefined&&(typeof reply!=='string'||!reply.trim()||reply.length>16000||
      args.generateNote===true||args.imageDescription!==undefined||actions&&!actions.has(String(args.action))))return false;
    return tool.validateArguments(args);
  }};
}
