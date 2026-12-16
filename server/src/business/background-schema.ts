export const backgroundSchema = `CREATE TABLE IF NOT EXISTS background_jobs(
      role TEXT NOT NULL, kind TEXT NOT NULL, event TEXT NOT NULL,
      due INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
      state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','done','cancelled','failed')),
      PRIMARY KEY(role,kind,event)) STRICT;
      CREATE INDEX IF NOT EXISTS background_due ON background_jobs(due) WHERE state='pending'`;
