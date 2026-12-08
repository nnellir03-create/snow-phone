import {performance} from 'node:perf_hooks';
import {fail} from './contracts.ts';
import type {Operation, TokenSections, UpstreamDiagnostic, Usage} from './contracts.ts';

type State = 'running' | 'succeeded' | 'failed' | 'cancelled';
export type RequestDetail = {
  requestId: string; turnId: string; attemptId?: string; scene: string; operation: Operation;
  profileId: string; model: string; provider: string; mock: boolean;
  protocol?: string; upstreamHost?: string; upstreamSupplier?: 'unknown'; upstream?: UpstreamDiagnostic;
  tokenSections?: TokenSections; estimatedInput?: number; outputBudget?: number; estimatedOutput?: number;
  estimationSource?: 'utf8_byte_upper_bound'; supplierUsage?: Usage;
  promptVersion?: string;
  usageSource: 'supplier' | 'estimate' | 'unavailable';
  calls: number; durationMs: number; state: State; error?: string;
  billing?: 'mock' | 'unknown' | 'usage_reported';
};
type Entry = {
  owner: string; controller: AbortController; started: number; detail: RequestDetail;
};

export class UsageTracker {
  private readonly entries = new Map<string, Entry>();
  private readonly submitted = new Set<string>();
  private running = 0;
  constructor(private readonly maxConcurrent: number) {}

  begin(owner: string, base: Omit<RequestDetail, 'durationMs' | 'calls' | 'state' | 'usageSource'>) {
    const action = base.operation === 'stream' ? 'text' : base.operation;
    const key = base.scene + ':' + action + ':' + (base.attemptId ?? base.turnId);
    if (this.submitted.has(key)) return fail(409, 'duplicate_turn');
    if (this.running >= this.maxConcurrent) return fail(429, 'gateway_busy');
    // Fail closed when the in-memory replay guard fills. Do not evict turn IDs silently.
    if (this.submitted.size >= 10000) return fail(503, 'turn_capacity');
    for (const [id, entry] of this.entries) {
      if (this.entries.size < 500) break;
      if (entry.detail.state !== 'running') this.entries.delete(id);
    }
    this.submitted.add(key);
    this.running++;
    const entry: Entry = {
      owner, controller: new AbortController(), started: performance.now(),
      detail: {...base, calls: 0, durationMs: 0, state: 'running', usageSource: base.estimatedInput === undefined ? 'unavailable' : 'estimate'}
    };
    this.entries.set(base.requestId, entry);
    return entry;
  }

  get(owner: string, id: string) {
    const entry = this.owned(owner, id);
    if (entry.detail.state === 'running') return {...entry.detail, durationMs: Math.round(performance.now() - entry.started)};
    return entry.detail;
  }

  cancel(owner: string, id: string) {
    const entry = this.owned(owner, id);
    if (entry.detail.state !== 'running') return fail(409, 'request_finished');
    entry.controller.abort(new Error('cancelled'));
  }

  finish(entry: Entry, state: Exclude<State, 'running'>, error?: string) {
    if (entry.detail.state !== 'running') return;
    this.running--;
    if (entry.detail.calls) entry.detail.billing = entry.detail.mock ? 'mock' :
      state === 'succeeded' && entry.detail.supplierUsage ? 'usage_reported' : 'unknown';
    Object.assign(entry.detail, {state, error, durationMs: Math.round(performance.now() - entry.started)});
  }

  private owned(owner: string, id: string) {
    const entry = this.entries.get(id);
    if (!entry || entry.owner !== owner) return fail(404, 'request_not_found');
    return entry;
  }
}
