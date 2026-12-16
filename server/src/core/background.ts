import type { ProfileRepository } from '../business/profile-repository.ts';
import { validId } from '../business/conversation-import.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

const id = z.string().min(1).max(128).regex(/^[^\x00-\x20]+$/);
const time = z.int().nonnegative();
const key = z.strictObject({ role: z.string().refine(validId), kind: id, event: id });
const task = key.extend({ due: time });
type Key = z.infer<typeof key>;
type Task = z.infer<typeof task>;
type Job = Readonly<Task & { attempts: number }>;
export type BackgroundDispatch = (job: Job, now: number) => Decision;
type Decision = 'done' | 'cancelled' | { deferUntil: number };
const where = 'role=? AND kind=? AND event=?';
const args = (k: Key) => [k.role, k.kind, k.event];

// Local synchronous writes only. A handler rechecks permission and quiet hours
// inside the transaction. Never perform network calls or external side effects.
export class BackgroundQueue {
  private db: DatabaseSync;
  constructor(private repo: ProfileRepository, private dispatch: BackgroundDispatch) {
    this.db = repo.enableBackground();
  }

  schedule(input: Task) {
    const job = task.parse(input);
    return this.repo.transaction(() => {
      if (!this.repo.get('char', job.role)) throw Error('Unknown background role');
      return this.db.prepare(`INSERT INTO background_jobs(role,kind,event,due)
      VALUES(?,?,?,?) ON CONFLICT(role,kind,event) DO NOTHING`)
      .run(...args(job), job.due).changes === 1;
    });
  }

  cancel(input: Key) {
    return this.repo.transaction(() => this.db.prepare(`UPDATE background_jobs SET state='cancelled'
      WHERE ${where} AND state='pending'`).run(...args(key.parse(input))).changes === 1);
  }

  tick(now: number) {
    time.parse(now);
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
      const decision = this.repo.get('char', job.role) ? this.dispatch(job, now) : 'cancelled';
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

export function registerBackground(app: FastifyInstance, queue: BackgroundQueue) {
  const poll = () => {
    try { queue.tick(Date.now()); }
    catch { app.log.warn('Background queue unavailable'); }
  };
  let timer: NodeJS.Timeout | undefined;
  app.addHook('onReady', async () => {
    poll();
    timer = setInterval(poll, 15000).unref();
  });
  app.addHook('preClose', async () => clearInterval(timer));
}
