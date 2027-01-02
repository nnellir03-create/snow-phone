import type {Topic} from '../policy/topics.ts';

export const domains={
  invite_star_trail:'game',
  place_shopping_order:'presents',place_takeout_order:'meals',read_daily_checkins:'habits',
  publish_character_moment:'moments',draft_user_moment:'moments',draft_user_reply:'moments',change_chat_theme:'theme',
  get_calendar_events:'calendar',get_upcoming_events:'calendar',create_calendar_event:'calendar',
  get_character_schedule:'activity',get_garden_status:'garden',get_garden_tasks:'garden',tend_shared_plant:'garden',manage_shared_garden:'garden',
  read_character_diary:'diary',read_relationship_date:'relationship',read_visible_moments:'moments',
  read_notes:'notes',create_signed_note:'notes',append_shared_note:'notes',read_shared_reading_position:'reading',leave_reading_bubble:'reading',
  search_shared_music:'music',manage_shared_music:'music',use_x_forum:'forum',give_user_simulated_money:'wallet',inspect_phone_app:'phone',
  recall_character_memory:'memory'
} satisfies Record<string,Topic>;
export function domain(name:string):Topic|undefined{
  return Object.hasOwn(domains,name)?domains[name as keyof typeof domains]:undefined;
}

// Preserve first-seen package order and the original order within each package.
export function groupTools<T extends {name:string}>(tools:readonly T[],route:(name:string)=>string){
  const groups=new Map<string,T[]>();
  for(const tool of tools){
    const key=route(tool.name);
    const group=groups.get(key);
    if(group)group.push(tool);
    else groups.set(key,[tool]);
  }
  return groups;
}

// This list only shortens discovery. The live definition, schema, permission,
// confirmation and execution policy still belong to the regular tool path.
const quickReads=new Set(['get_calendar_events','get_upcoming_events','get_character_schedule',
  'get_garden_status','get_garden_tasks','read_notes','read_shared_reading_position',
  'read_daily_checkins','read_relationship_date','read_character_diary','read_visible_moments',
  'search_shared_music','recall_character_memory']);
export const quickRead=(name:string)=>quickReads.has(name);

export const forumReads=['browse','thread','view_profile','inbox'] as const;
export type ForumRead=typeof forumReads[number];
export const isForumRead=(value:unknown)=>forumReads.some(action=>action===value);
