import {dailyTools,dailyKind} from './daily-tools.ts';
import {shopNoteTools} from './shop-note-tools.ts';
import {coupleReadingTools} from './couple-reading-tools.ts';
import {musicChatTools} from './music-chat-tools.ts';

export const accountPackageTools=[...shopNoteTools,...coupleReadingTools,...musicChatTools,...dailyTools] as const;
export const packageTool=(name:string)=>accountPackageTools.find(tool=>tool.name===name);


const cards=new Set(['start_voice_call','invite_amber','listen_invite','invite_star_trail']);
export const musicWrite=(name:string)=>musicChatTools.some(tool=>tool.name===name);
export function reservations(name:string,action?:unknown){
  const result:string[]=[];
  if(dailyKind(name))result.push(name);
  if(cards.has(name))result.push('invitation');
  if(musicWrite(name)||name==='manage_shared_music'&&action!=='list')result.push('music');
  if(['tend_shared_plant','manage_shared_garden','comment_garden_harvest'].includes(name))result.push('garden');
  if(['create_signed_note','edit_signed_note','append_shared_note','set_signed_note_star'].includes(name))result.push('notes');
  if(['change_chat_theme','create_calendar_event','change_character_avatar','react_to_message',
    'couple_question','keep_message','expedite_shopping_gift'].includes(name))result.push(name);
  return result;
}
