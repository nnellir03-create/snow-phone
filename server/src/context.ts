import {Buffer} from 'node:buffer';
import {z} from 'zod';
import {fail, section, textInput} from './contracts.ts';
import type {Message, ModelParams, TokenSections} from './contracts.ts';
import {systemPrompt} from './prompts.ts';

type TextInput = z.infer<typeof textInput>;
const forumHandleLimit = 30;
const forumBioLimit = 200;
const generatedPosts = z.array(z.object({
  name: z.string().max(100), handle: z.string().min(1).max(forumHandleLimit).regex(/^[A-Za-z0-9_]+$/),
  bio: z.string().max(forumBioLimit), text: z.string().min(1).max(1000),
  translation: z.string().max(1000).optional(), comments: z.array(z.string().max(500)).max(30)
})).min(1).max(20);
type Scene = {
  operations: ('text' | 'stream')[]; history: number; worldbook?: boolean;
  output?: typeof generatedPosts; context?: z.ZodType; defaultOutput?: number
};
const locale = section.max(40).optional();
const responseLanguage = z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/).optional();

export class LanguageScenes {
  private readonly scenes = new Map<string, Scene>(Object.entries({
    'desktop-note': {operations: ['text', 'stream'], history: 8,
      context: z.strictObject({locale, responseLanguage})},
    'desktop-note-plan': {operations:['text'],history:8,
      context:z.strictObject({localTime:z.string().regex(/^\d{2}:\d{2}$/),responseLanguage})},
    'garden-note': {operations: ['text'], history: 0, context: z.strictObject({responseLanguage, gardenRecord: section})},
    'moment-reply': {operations:['text'],history:0},
    'character-schedule': {operations:['text'],history:12,defaultOutput:512,
      context:z.strictObject({day:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),responseLanguage})},
    'character-diary': {operations:['text'],history:40,defaultOutput:768,
      context:z.strictObject({day:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),responseLanguage})},
    'moment-update': {operations:['text'],history:8},
    'moment-update-with-image': {operations:['text'],history:8},
    'habit-wake-up': {operations:['text'],history:8,defaultOutput:256},
    'together-invite-generate': {operations:['text'],history:12},
    'together-invite': {operations:['text'],history:0},
    'delivery-shops': {operations: ['text'], history: 0, defaultOutput: 3072, context: z.strictObject({theme: section, existingNames: section})},
    'phone-sync': {operations: ['text'], history: 0, defaultOutput: 4096, context: z.strictObject({phoneContext: section})},
    'shopping-recommendation': {operations: ['text'], history: 0, defaultOutput: 2048, context: z.strictObject({categories: section, conversation: section})},
    'toys-chat': {operations: ['text'], history: 30, worldbook: true, context: z.strictObject({interactionPreferences: section})},
    'forum-generate': {operations: ['text', 'stream'], history: 0, output: generatedPosts,
      context: z.strictObject({locale, responseLanguage, countries: section.optional(), postCount: z.string().regex(/^(?:[1-9]|1\d|20)$/).optional(),
        replyCount: z.string().regex(/^(?:[0-9]|[12]\d|30)$/).optional(), variation: section.max(100).optional()})},
    'forum-reply': {operations: ['text', 'stream'], history: 0, worldbook: true,
      context: z.strictObject({locale, responseLanguage, actorKind: z.enum(['character','stranger']).optional(), parent: section.optional(), post: section.optional()})},
    'book-discussion': {operations: ['text', 'stream'], history: 5, worldbook: true,
      context: z.strictObject({locale, responseLanguage, book: section.optional(), chapter: section.optional(), excerpt: section.max(2400).optional()})},
    'private-chat': {operations: ['text', 'stream'], history: 12, context: z.strictObject({
      responseLanguage: z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/).optional(),
      reactions: section.max(400).optional(),
      media: z.enum(['voice','image','voice,image']).optional(),
      thought:section.max(240).optional(), perspective:section.max(240).optional(), wish:section.max(240).optional(),
      texting:z.literal('enabled').optional(), singleBubble:z.literal('enabled').optional(),
      memeSearch:z.literal('enabled').optional(), phonePreview:section.max(4000).optional()
    })},
    'voice-call-text': {operations: ['text', 'stream'], history: 8},
    'model-test': {operations: ['text', 'stream'], history: 0}
  }));

  get(name: string, operation: 'text' | 'stream'): Scene {
    const scene = this.scenes.get(name);
    if (!scene || !scene.operations.includes(operation)) return fail(422, 'scene_unsupported');
    return scene;
  }

  validateOutput(scene: Scene, text: string, app?: TextInput['app'], exactCounts=true) {
    if (!text.trim()) return fail(502, 'invalid_provider_output');
    if (!scene.output) return;
    let data: unknown;
    try { data = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')); }
    catch { return fail(502, 'invalid_structured_output'); }
    if(!exactCounts){
      const wrapped=z.object({posts:z.array(z.unknown())}).safeParse(data);
      if(wrapped.success)data=wrapped.data.posts;
      const row=z.object({name:z.string().trim().min(1),text:z.string().trim().min(1),handle:z.unknown().optional(),
        bio:z.unknown().optional(),translation:z.unknown().optional(),comments:z.unknown().optional()});
      const limit=Math.min(20,Number(app?.postCount??20));
      data=Array.isArray(data)?data.slice(0,limit).flatMap(value=>{
        const parsed=row.safeParse(value);
        if(!parsed.success)return [];
        const post=parsed.data;
        const clean=(value:unknown,length:number)=>typeof value==='string'?value.trim().slice(0,length):'';
        return [{name:clean(post.name,100),text:clean(post.text,1000),
          handle:(typeof post.handle==='string'?post.handle.replace(/[^a-zA-Z0-9_]/g,'').slice(0,forumHandleLimit):'')||'reader',
          bio:clean(post.bio,forumBioLimit),
          translation:clean(post.translation,1000),comments:Array.isArray(post.comments)
            ?post.comments.slice(0,30).map(comment=>clean(comment,500)).filter(Boolean):[]}];
      }):data;
    }
    const result = scene.output.safeParse(data);
    const postCount = app?.postCount;
    const replyCount = app?.replyCount;
    if (!result.success || (exactCounts&&((postCount !== undefined && result.data.length !== Number(postCount)) ||
        (replyCount !== undefined && result.data.reduce((sum, post) => sum + post.comments.length, 0) !== Number(replyCount))))) {
      return fail(502, 'invalid_structured_output');
    }
    return JSON.stringify(result.data);
  }
}

export interface WorldbookSource {
  resolvedContext(scene: string, input: TextInput): string;
}
export interface MemorySource {
  resolvedContext(scene: string, input: TextInput): string;
}
export interface ToolPolicy {
  allowedTools(scene: string): readonly string[];
}

// The legacy client supplies only the result of its existing worldbookContext function.
export const legacyWorldbookSource: WorldbookSource = {
  resolvedContext: (scene, input) => scene === 'forum-reply' && input.app?.actorKind !== 'character'
    ? '' : input.worldbook ?? ''
};

const estimate = (content: string) => Buffer.byteLength(content, 'utf8') + 12;
export const estimateText = estimate;

export class ContextBuilder {
  constructor(private readonly worldbooks = legacyWorldbookSource) {}

  build(name: string, scene: Scene, input: TextInput, params: {input: number; settings: Pick<ModelParams, 'history' | 'callHistory' | 'maxReplies'>}) {
    if (scene.context && input.app && !scene.context.safeParse(input.app).success) return fail(400, 'invalid_scene_context');
    const tokens: TokenSections = {system: 0, persona: 0, history: 0, worldbook: 0, memory: 0, app: 0, current: 0};
    const messages: Message[] = [];
    let remaining = params.input - 4;
    const take = (section: keyof TokenSections, role: Message['role'], content: string) => {
      const cost = estimate(content);
      if (cost > remaining) return false;
      tokens[section] += cost;
      remaining -= cost;
      messages.push({role, content});
      return true;
    };

    const rules = systemPrompt(name, {maxReplies: input.app?.singleBubble ? 1 : params.settings.maxReplies,
      reactions: Boolean(input.app?.reactions), texting: Boolean(input.app?.texting)})+
      (input.userAvatar?' The attached image is the user’s profile avatar. Use it only as visual reference for the user’s appearance.':'');
    if (!take('system', 'system', rules) || !take('current', 'user', input.current.text)) {
      return fail(422, 'context_budget_exceeded');
    }
    const current = messages.pop()!;
    if (input.persona) take('persona', 'user', 'Persona\n' + JSON.stringify(input.persona));
    if (input.app && !take('app', 'user', 'Application context\n' + JSON.stringify(input.app))) {
      return fail(422, 'context_budget_exceeded');
    }
    if (scene.worldbook) {
      const lore = this.worldbooks.resolvedContext(name, input);
      if (lore) take('worldbook', 'user', 'Worldbook entries\n' + lore);
    }
    if (name === 'private-chat' && input.memories?.length) {
      take('memory', 'user', 'Saved local memories\n' + JSON.stringify(input.memories));
    }

    const latest = input.history.at(-1);
    const history = input.history.filter(item => !(input.current.id && item.id === input.current.id) &&
      !(item === latest && !item.id && item.role === 'user' && item.text === input.current.text));
    const turns: typeof history[] = [];
    for (const message of history) {
      const lastTurn = turns.at(-1);
      if (message.role === 'assistant' && lastTurn?.[0].role === 'user') lastTurn.push(message);
      else turns.push([message]);
    }
    const count = (name === 'voice-call-text' ? params.settings.callHistory : params.settings.history) ?? scene.history;
    const selected: typeof history = [];
    for (const turn of (count ? turns.slice(-count).reverse() : [])) {
      const cost = turn.reduce((sum, message) => sum + estimate(message.text), 0);
      if (cost > remaining) break;
      selected.unshift(...turn);
      remaining -= cost;
      tokens.history += cost;
    }
    messages.push(...selected.map(({role, text}) => ({role, content: text})), current);
    return {messages, tokens, framingEstimate: 4};
  }
}
