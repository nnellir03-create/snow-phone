import {z} from 'zod';
import type {Tool} from '../b1/tool-codec.ts';
import type {workflowSchema} from './private-workflow.ts';

export const catalogName=z.string().trim().min(1).max(80).regex(/^(?!.*\d{7})[^:<>@/\\\r\n]+$/);
export function songInput(title:string,artist:string){
  return z.strictObject({title:catalogName.describe(title),artist:catalogName.optional().describe(artist)})
    .refine(value=>value.title.length+(value.artist?.length??0)<=119);
}
const song=songInput('The public song title, without private information.','The public artist name, if known.');
const pending=z.strictObject({status:z.enum(['pending_delivery','unavailable'])});
const empty=z.strictObject({});
const music={pack:'music',permission:'music.control'} as const;

// Only after strict outer parsing. The workflow still validates the stripped
// arguments, rechecks live grants and releases the reply on a verified receipt.
export function normalizeListenInvite<T extends z.infer<typeof workflowSchema>>(plan:T,tools:readonly Tool[]){
  const [step]=plan.steps;
  if(plan.steps.length!==1||Object.keys(plan).length!==1||step.name!=='listen_invite'||
    step.when||step.bind||step.select)return plan;
  const {replyWithCard,...args}=step.arguments;
  if(typeof replyWithCard!=='string'||!replyWithCard.trim()||replyWithCard.length>16000||
    typeof args.artist!=='string'||!song.safeParse(args).success||
    !tools.find(tool=>tool.name===step.name)?.validateArguments(step.arguments))return plan;
  return {...plan,steps:[{...step,arguments:args}],replyAfterSuccess:replyWithCard.trim()};
}

export const musicChatTools=[
  {...music,name:'listen_invite',risk:3,
    description:'Invite the user to listen together. When the title and artist are known, call listen_invite directly. The invitation accompanies your reply. Only the user can join or start playback.',
    input:song,output:pending},
  {...music,name:'song_share',risk:3,
    description:'Attach the current shared song to your next reply. This does not publish anything outside the conversation.',
    input:empty,output:pending},
  {...music,name:'song_comment',risk:3,
    description:'Attach a short personal comment about the current shared song to your reply. This does not post a public comment.',
    input:z.strictObject({text:z.string().trim().min(1).max(400).describe('Your own comment for the user.')}),
    output:pending},
  {...music,name:'song_like',risk:3,
    description:'Ask the user before liking the current shared song on their linked NetEase account. Respect a refusal. Only report success after verification.',
    input:empty,output:z.strictObject({status:z.enum(['ok','declined','unavailable'])})},
  {...music,name:'share_music_comment',risk:3,
    description:'Quote one offered comment about the current shared song and add a personal reflection in this chat. Use only an identifier from the current offer.',
    input:z.strictObject({
      commentId:z.string().regex(/^[1-4]$/).describe('The identifier of the offered comment.'),
      reflection:z.string().trim().min(1).max(500).describe('Your original reflection for the user.')
    }),output:pending}
] as const;
