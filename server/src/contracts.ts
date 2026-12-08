import {z} from 'zod';

export type UpstreamDiagnostic = {
  status: number; reportedStatus?: number; errorType?: 'openai_error'; cfRay?: string;
};

export class GatewayError extends Error {
  constructor(readonly status: number, readonly code: string, readonly upstream?: UpstreamDiagnostic) {
    super(code);
  }
}

export const fail = (status: number, code: string): never => { throw new GatewayError(status, code); };
export const parse = <T>(schema: z.ZodType<T>, input: unknown): T => {
  const result = schema.safeParse(input);
  if (!result.success) return fail(400, 'invalid_request');
  return result.data;
};

export const operations = ['text', 'stream', 'models', 'stt', 'tts', 'image'] as const;
export type Operation = typeof operations[number];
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
export const textInput = z.strictObject({
  current: z.strictObject({id: id.optional(), text: section.min(1)}),
  persona: z.record(id, z.string().max(4000)).optional(),
  history: z.array(z.strictObject({id: id.optional(), role: z.enum(['user', 'assistant']), text: section})).max(100),
  worldbook: section.optional(),
  memories: z.array(section.max(500)).max(12).optional(),
  app: z.record(id, section).optional()
});
export const requestFields = {scene: id, turnId, authorizeReal: z.boolean().optional()};
export type TokenSections = Record<'system' | 'persona' | 'history' | 'worldbook' | 'memory' | 'app' | 'current', number>;
export type Message = {role: 'system' | 'user' | 'assistant'; content: string};
export type Usage = {input?: number; output?: number; total?: number};
export const MAX_MEDIA_BYTES = 2 * 1024 * 1024;
export const BODY_LIMIT = 3 * 1024 * 1024;

export function base64Bytes(value: string, maximum: number, status = 413) {
  if (value.length > Math.ceil(maximum / 3) * 4) return fail(status, 'media_too_large');
  if (!value.length || value.length % 4 || /[^a-zA-Z0-9+/=]/.test(value) ||
      value.slice(0, -2).includes('=') || (value.endsWith('=') && value.at(-2) === '=' && value.at(-3) === '=')) {
    return fail(status === 413 ? 400 : status, 'invalid_media');
  }
  const data = Buffer.from(value, 'base64');
  if (data.toString('base64') !== value) return fail(status === 413 ? 400 : status, 'invalid_media');
  if (data.length > maximum) return fail(status, 'media_too_large');
  return data;
}
