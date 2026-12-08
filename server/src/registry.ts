import {z} from 'zod';
import {fail, id, modelParams, operations, parse} from './contracts.ts';
import type {ModelParams, Operation} from './contracts.ts';

const kind = z.enum(['text', 'voice', 'image']);
const parameterNames = ['temperature', 'topP', 'frequency', 'presence'] as const;
export {parameterNames};

export const profileSchema = z.strictObject({
  id, label: z.string().max(100).optional(),
  kind, provider: id, model: z.string().min(1).max(150)
    .refine(value => value === value.trim() && !/[\p{C}\u2028\u2029]/u.test(value)),
  enabled: z.boolean().default(true), api: z.url().optional(), credentialRef: id.optional(),
  voiceId: id.optional(), models: z.array(z.string().max(150)).max(200).optional(),
  capabilities: z.array(z.enum(operations)).min(1),
  parameters: z.array(z.enum(parameterNames)).default([]),
  outputField: z.enum(['max_tokens', 'max_completion_tokens']).default('max_tokens'),
  streamUsage: z.boolean().default(false),
  imageResponseFormat: z.boolean().default(true),
  maxInput: z.number().int().min(128).max(500000).default(16000),
  maxOutput: z.number().int().min(1).max(128000).default(1024),
  contextWindow: z.number().int().min(129).max(600000).default(18000),
  options: modelParams.optional()
});
export type Profile = z.infer<typeof profileSchema>;
export const configuration = z.strictObject({
  profiles: z.array(profileSchema).max(100),
  defaults: z.strictObject({text: id.optional(), voice: id.optional(), image: id.optional()}),
  bindings: z.record(id, id).default({})
});
export type Configuration = z.infer<typeof configuration>;
export type Kind = z.infer<typeof kind>;

export const operationKind: Partial<Record<Operation, Kind>> = {
  text: 'text', stream: 'text', tts: 'voice', stt: 'voice', image: 'image'
};

export class ModelRegistry {
  readonly config: Configuration;
  readonly profiles = new Map<string, Profile>();

  constructor(input: unknown) {
    this.config = parse(configuration, input);
    for (const profile of this.config.profiles) {
      if (this.profiles.has(profile.id) || profile.capabilities.some(op => operationKind[op] && operationKind[op] !== profile.kind)) {
        fail(400, 'invalid_model_configuration');
      }
      this.profiles.set(profile.id, profile);
    }
  }

  profile(id: string, operation?: Operation): Profile {
    const profile = this.profiles.get(id);
    if (!profile) return fail(422, 'model_not_configured');
    if (!profile.enabled) return fail(422, 'model_disabled');
    if (operation && (!profile.capabilities.includes(operation) ||
        (operationKind[operation] && profile.kind !== operationKind[operation]))) {
      return fail(422, 'capability_unsupported');
    }
    return profile;
  }

  selectMedia(scene: string, operation: 'stt' | 'tts' | 'image') {
    const modelId = this.config.bindings[scene] ?? this.config.defaults[operationKind[operation]!];
    if (!modelId) return fail(422, 'model_not_configured');
    return this.profile(modelId, operation);
  }

  publicProfiles() {
    return [...this.profiles.values()].map(({id, label, kind, provider, model, enabled, capabilities, parameters}) =>
      ({id, label, kind, provider, model, enabled, capabilities, parameters}));
  }
}

export function resolveParams(profile: Profile, supplied?: ModelParams) {
  const settings = {...profile.options, ...supplied};
  const outbound: Record<string, number> = {};
  const keys = {temperature: 'temperature', topP: 'top_p', frequency: 'frequency_penalty', presence: 'presence_penalty'};
  for (const name of parameterNames) {
    const value = settings[name];
    if (value === undefined) continue;
    if (!profile.parameters.includes(name)) return fail(422, 'parameter_unsupported');
    outbound[keys[name]] = value;
  }
  const output = Math.min(settings.tokens ?? profile.maxOutput, profile.maxOutput, profile.contextWindow - 128);
  outbound[profile.outputField] = output;
  return {outbound, output, input: Math.min(profile.maxInput, profile.contextWindow - output), settings};
}

// Explicit local conversion for existing browser profiles. It never reads sessionKeys.
export function importLegacySettings(settings: Record<string, unknown>, enrich: (kind: Kind, entry: unknown) => unknown) {
  const keys = [...parameterNames, 'tokens', 'history', 'callHistory'];
  const options = parse(modelParams, Object.fromEntries(keys.filter(key => Object.hasOwn(settings, key))
    .map(key => [key, settings[key]])));
  const profiles: Profile[] = [];
  const defaults: Record<string, unknown> = {};
  for (const kind of ['text', 'voice', 'image'] as const) {
    const key = kind + 'Model';
    const entries = settings[key];
    if (Array.isArray(entries)) {
      for (const entry of entries) {
        const profile = parse(profileSchema, enrich(kind, entry));
        if (profile.kind !== kind) return fail(422, 'invalid_model_configuration');
        if (kind === 'text') profile.options = {...options, ...profile.options};
        profiles.push(profile);
      }
    }
    if (settings[key + 'Active'] !== undefined) defaults[kind] = settings[key + 'Active'];
  }
  return parse(configuration, {profiles, defaults});
}
