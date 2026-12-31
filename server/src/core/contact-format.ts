import {z} from 'zod';
import {chatMediaKinds,mediaAction,safeSceneDescription} from './chat-media.ts';
import {contactFormatV1} from '../prompts.ts';
import {sendContact,contactText} from './agent-runtime.ts';

export const chatFormat=z.strictObject({
  limit:z.int().min(1).max(100),texting:z.boolean(),
  media:z.array(z.enum(['voice','image'])).max(2),
  stickers:z.array(z.tuple([z.int().nonnegative(),z.string().trim().min(1).max(32)])).max(64).optional()
});
export type ChatFormat=z.infer<typeof chatFormat>;
// Preserve line breaks inside a bubble while applying the same safety checks to its text.
const safeLine=contactText(16000);
const line=z.string().trim().min(1).max(16000).refine(text=>safeLine.safeParse(text.replace(/\r?\n/g,' ')).success);
export const contactFields={
  text:z.union([line,z.array(line).min(1).max(100)]),
  media:mediaAction.optional(),stickerIndex:z.int().nonnegative().optional()
};
const formatted=sendContact.extend(contactFields);
export type ContactChoice=z.infer<typeof formatted>;
export function contactFormat(format:ChatFormat|undefined,history:readonly {author:string;text:string}[]){
  const kinds=chatMediaKinds(format?.media.join(','),history.filter(m=>m.author==='user').slice(-4).map(m=>m.text).join('\n'));
  const limit=format?.limit??1;
  return {
    prompt:format?contactFormatV1(limit,format.texting,[...kinds],!!format.stickers?.length):'',
    parse(choice:ContactChoice){
      const bubbles=Array.isArray(choice.text)?choice.text:[choice.text];
      if(bubbles.length>limit||!format&&!sendContact.shape.text.safeParse(choice.text).success)return;
      const media=choice.media;
      if(media&&(!kinds.has(media.kind)||media.bubbleIndex>=bubbles.length||
        media.kind==='voice'&&bubbles[media.bubbleIndex]!.length>5000||
        media.kind==='image'&&!safeSceneDescription(media.description)))return;
      const sticker=format?.stickers?.find(([index])=>index===choice.stickerIndex);
      if(choice.stickerIndex!==undefined&&(!sticker||media))return;
      return {text:bubbles[0]!,extras:{...(bubbles.length>1&&{following:bubbles.slice(1)}),
        ...(media&&{media}),...(sticker&&{sticker:{index:sticker[0],name:sticker[1]}})}};
    }
  };
}
