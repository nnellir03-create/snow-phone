import {z} from 'zod';

const catalogText=z.string().trim().min(1).max(80).regex(/^(?!.*\d{7})[^:<>@/\\\r\n]+$/);
const song=z.strictObject({
  title:catalogText.describe('The public song title, without private information.'),
  artist:catalogText.optional().describe('The public artist name, if known.')
}).refine(value=>value.title.length+(value.artist?.length??0)<=119);
const pending=z.strictObject({status:z.enum(['pending_delivery','unavailable'])});
const empty=z.strictObject({});
const music={pack:'music',permission:'music.control'} as const;

export const musicChatTools=[
  {...music,name:'listen_invite',risk:3,
    description:'Invite the user to listen together to one matching song. The invitation is delivered with your reply. Only the user can join or start playback.',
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
