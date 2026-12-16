import type { ProfileRepository, ProfileRow } from '../business/profile-repository.ts';
import { validId } from '../business/conversation-import.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

const id = z.string().min(1).max(128).regex(/^[^\x00-\x20]+$/);
const time = z.int().nonnegative();
const key = z.strictObject({ kind: id, event: id });
const task = key.extend({ due: time });
type Key = z.infer<typeof key>;
type Task = z.infer<typeof task>;
type Job = Readonly<Task & { role: string; attempts: number }>;
type Decision = 'done' | 'cancelled' | { deferUntil: number };
type Action = 'create' | 'query' | 'cancel' | 'execute';

// Internal, reviewed synchronous functions only. Policy checks are pure.
// No network, model, OB or other external side effects in a job.
type Handler = {
  enabled: (profile: Readonly<ProfileRow>) => boolean;
  allows: (profile: Readonly<ProfileRow>, action: Action, event: string) => boolean;
  run: (job: Job, now: number) => Decision;
};
export type BackgroundRegistry = ReadonlyMap<string, Readonly<Handler>>;
const where = 'role=? AND kind=? AND event=?';
const args = (k: Key & {role:string}) => [k.role, k.kind, k.event];

export class BackgroundQueue {
  private db: DatabaseSync;
  private handlers = new Map<string, Readonly<Handler>>();
  constructor(private repo: ProfileRepository, registry: BackgroundRegistry) {
    for (const [kind, handler] of registry) {
      const {enabled, allows, run} = handler;
      for (const fn of [enabled, allows, run]) {
        if (typeof fn !== 'function' || Object.prototype.toString.call(fn) !== '[object Function]')
          throw Error('Expected a synchronous background handler');
      }
      this.handlers.set(id.parse(kind), Object.freeze({enabled, allows, run}));
    }
    if (!this.handlers.size) throw Error('Missing background handlers');
    this.db = repo.enableBackground();
  }

  private authorized(k: Key & {role:string}, action: Action) {
    const handler = this.handlers.get(k.kind);
    const profile = this.repo.get('char', k.role);
    if (!handler || !profile) return;
    Object.freeze(profile);
    if (handler.enabled(profile) === true && handler.allows(profile, action, k.event) === true)
      return handler;
  }

  // Bind once from trusted server context. Command bodies cannot select another role.
  forRole(role: string) {
    if (!validId(role)) throw Error('Invalid background role');
    const check = (input: Key, action: Action) => {
      const k = {...input, role};
      if (!this.authorized(k, action)) throw Error('Background action denied');
      return k;
    };
    return Object.freeze({
      schedule: (input: Task) => this.repo.transaction(() => {
        const job = task.parse(input);
        const k = check(job, 'create');
        return this.db.prepare(`INSERT INTO background_jobs(role,kind,event,due)
          VALUES(?,?,?,?) ON CONFLICT(role,kind,event) DO NOTHING`)
          .run(...args(k), job.due).changes === 1;
      }),
      query: (input: Key) => {
        this.repo.assertActive();
        const k = check(key.parse(input), 'query');
        return this.db.prepare(`SELECT due,attempts,state FROM background_jobs WHERE ${where}`).get(...args(k));
      },
      cancel: (input: Key) => this.repo.transaction(() => {
        const k = check(key.parse(input), 'cancel');
        return this.db.prepare(`UPDATE background_jobs SET state='cancelled'
          WHERE ${where} AND state='pending'`).run(...args(k)).changes === 1;
      })
    });
  }

  tick(now: number) {
    time.parse(now);
    this.repo.assertActive();
    const db = this.db;
    if (db.isTransaction) throw Error('Nested background tick');
    const batch = db.prepare(`SELECT rowid FROM background_jobs
      WHERE state='pending' AND due<=? ORDER BY due,rowid LIMIT 32`).all(now);
    for (const { rowid } of batch) {
      this.repo.transaction(() => {
        const row = db.prepare(`SELECT role,kind,event,due,attempts FROM background_jobs
          WHERE rowid=? AND state='pending' AND due<=?`).get(rowid, now);
        if (row) this.run(Object.freeze(row) as Job, now);
      });
    }
  }

  private run(job: Job, now: number) {
    const db = this.db;
    db.exec('SAVEPOINT background_action');
    let state = 'pending', due = job.due, attempts = job.attempts;
    let result: Decision | undefined;
    try {
      const handler = this.authorized(job, 'execute');
      const decision = handler ? handler.run(job, now) : 'cancelled';
      result = decision === 'done' || decision === 'cancelled'
        ? decision : { deferUntil: time.gt(now).parse(decision.deferUntil) };
    } catch {
      result = undefined;
    }
    // The handler's cancellation is inside the savepoint too. Capture it before undoing effects.
    const cancelled = db.prepare(`SELECT 1 FROM background_jobs WHERE ${where} AND state='cancelled'`).get(...args(job));
    if (cancelled) result = 'cancelled';
    if (result === 'done') state = result;
    else {
      db.exec('ROLLBACK TO background_action');
      if (result === 'cancelled') state = result;
      else if (result) due = result.deferUntil;
      else {
        attempts++;
        const retry = now + 30000 * 2 ** (attempts - 1);
        if (attempts >= 3 || !Number.isSafeInteger(retry)) state = 'failed';
        else due = retry;
      }
    }
    db.exec('RELEASE background_action');
    db.prepare(`UPDATE background_jobs SET state=?,due=?,attempts=? WHERE ${where}`)
      .run(state, due, attempts, ...args(job));
  }
}

// Encapsulated Fastify plugins share their root HTTP server.
const registered = new WeakSet<FastifyInstance['server']>();
export function registerBackground(app: FastifyInstance, queue: BackgroundQueue) {
  if (registered.has(app.server)) throw Error('Background scheduler already registered');
  registered.add(app.server);
  let closed = false;
  const poll = () => {
    if (closed) return;
    try { queue.tick(Date.now()); }
    catch { app.log.warn('Background queue unavailable'); }
  };
  let timer: NodeJS.Timeout | undefined;
  app.addHook('onReady', async () => {
    poll();
    timer = setInterval(poll, 15000).unref();
  });
  app.addHook('preClose', async () => { closed = true; clearInterval(timer); });
}
