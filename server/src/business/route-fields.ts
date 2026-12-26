import {z} from 'zod';
import {validId} from './conversation-import.ts';

export const id=z.string().refine(validId);
export const revision=z.number().int().min(0).max(Number.MAX_SAFE_INTEGER-1);
export const payload=z.record(z.string(),z.unknown());
