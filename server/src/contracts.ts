import {z} from 'zod';

export const languageModelIdSchema=z.string().trim().min(1).max(200).regex(/^[^\p{Cc}]+$/u);

export class ServiceError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}

export const fail = (status: number, code: string): never => { throw new ServiceError(status, code); };
export const parse = <T>(schema: z.ZodType<T>, input: unknown): T => {
  const result = schema.safeParse(input);
  if (!result.success) return fail(400, 'invalid_request');
  return result.data;
};

export const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
export const turnId = z.uuid();
export const modelParams = z.strictObject({
  temperature: z.number().min(0).max(2).optional(),
  topP: z.number().min(0).max(1).optional(),
  frequency: z.number().min(-2).max(2).optional(),
  presence: z.number().min(-2).max(2).optional(),
  tokens: z.number().int().min(1).max(128000).optional(),
  history: z.number().int().min(0).max(1000).optional(),
  callHistory: z.number().int().min(0).max(1000).optional(),
  maxReplies: z.number().int().min(1).max(100).optional()
});
export type ModelParams = z.infer<typeof modelParams>;
export const section = z.string().max(16000);
// A bubble boundary may only subdivide the original text, never replace it.
export function userBubbles(text:string,parts:unknown):string[]{
  return Array.isArray(parts)&&parts.length>1&&parts.length<=text.length&&
    parts.every(value=>typeof value==='string'&&value.length>0)&&parts.join('\n')===text?parts:[text];
}
export function messageParts(item:{text:string;bubbleParts?:unknown;kind?:string;voiceCaption?:string}){
  const {text,bubbleParts,voiceCaption}=item;
  if(item.kind==='voiceMessage'&&voiceCaption&&text.startsWith(voiceCaption+'\n')){
    const parts=userBubbles(voiceCaption,bubbleParts);
    if(parts.length>1)return [...parts,text.slice(voiceCaption.length+1)];
  }
  return userBubbles(text,bubbleParts);
}

const bubbleParts=z.array(section.min(1)).max(8000).optional();
export const textInput = z.strictObject({
  current: z.strictObject({id: id.optional(), text: section.min(1), bubbleParts}),
  persona: z.record(id, section).optional(),
  userAvatar: z.string().max(65536).regex(/^[A-Za-z0-9+/]+={0,2}$/).optional(),
  history: z.array(z.strictObject({id: id.optional(), role: z.enum(['user', 'assistant']), text: section, bubbleParts})).max(100),
  worldbook: section.optional(),
  worldbookLimited: z.boolean().optional(),
  // UTF-16 lengths of the heading and each complete entry, in wire order.
  worldbookLayout: z.array(z.array(z.int().min(1).max(16000)).min(2).max(8001)).max(3200).optional(),
  memories: z.array(section.max(500)).max(12).optional(),
  app: z.record(id, section).optional()
});
export type TokenSections = Record<'system' | 'persona' | 'history' | 'worldbook' | 'memory' | 'app' | 'current', number>;
export type Message = {role: 'system' | 'user' | 'assistant'; content: string};
export type Usage = {input?: number; output?: number; total?: number};
