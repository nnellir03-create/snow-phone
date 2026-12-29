import type {DatabaseSync} from 'node:sqlite';

// One private chat per character in an account database. Never accept a chat
// identifier from the submitted profile or use it in place of an owner check.
export const chatId=(role:string)=>'private:'+role;
const entry=(prefix:string)=>`CASE WHEN ${prefix}author IN ('char','assistant') AND ${prefix}source_ordinal IS NULL
  AND length(${prefix}attempt_id)>0 THEN 'reply:'||${prefix}attempt_id ELSE 'message:'||${prefix}id END`;
const stamp=(prefix:string)=>`CASE
  WHEN typeof(${prefix}created_at) IN ('integer','real') AND abs(CAST(${prefix}created_at AS REAL))<=9007199254740991
    THEN CAST(${prefix}created_at AS INTEGER)
  WHEN typeof(${prefix}created_at)='text' AND ${prefix}created_at GLOB '????-??-??*'
    THEN CAST(round(unixepoch(${prefix}created_at,'subsec')*1000) AS INTEGER)
  END`;

// The timeline stores an envelope, never a second copy of message content.
// Old rows are indexed without touching payloads, versions or evidence links.
export const timelineSchema=`
CREATE TABLE IF NOT EXISTS chat_entries(
  chat_id TEXT NOT NULL, entry_id TEXT NOT NULL, sent_at INTEGER NOT NULL,
  role_id TEXT NOT NULL CHECK(chat_id='private:'||role_id),
  PRIMARY KEY(chat_id,entry_id)
) STRICT;
CREATE INDEX IF NOT EXISTS chat_time ON chat_entries(chat_id,sent_at,entry_id);
CREATE INDEX IF NOT EXISTS chat_parts ON messages(role_id,(${entry('')}),deleted,bubble,id);
INSERT OR IGNORE INTO chat_entries(chat_id,entry_id,sent_at,role_id)
  SELECT 'private:'||role_id,${entry('')},coalesce(${stamp('')},ordinal),role_id
  FROM messages ORDER BY role_id,ordinal,bubble,id;
`;

// Called once for the complete accepted reply, before saving display parts.
// An operation replay returns its receipt before reaching this write.
export function recordReply(db:DatabaseSync,role:string,attempt:string,time:unknown){
  const parsed=typeof time==='string'?Date.parse(time):time;
  const sentAt=typeof parsed==='number'&&Number.isSafeInteger(parsed)?parsed:Date.now();
  db.prepare('INSERT INTO chat_entries(chat_id,entry_id,sent_at,role_id) VALUES(?,?,?,?)')
    .run(chatId(role),'reply:'+attempt,sentAt,role);
  return sentAt;
}

export function installTimeline(db:DatabaseSync){
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='chat_parts'").get())db.exec(timelineSchema);
  db.exec(`CREATE TEMP VIEW IF NOT EXISTS conversation_parts AS
    SELECT messages.*, ${entry('')} AS entry_id FROM main.messages`);
  // Temporary triggers run on the business writer only. Recovery replays the
  // committed envelope and raw rows together without firing them a second time.
  for(const [name,event] of [['new','INSERT'],['replacement','UPDATE OF attempt_id,source_ordinal']] as const){
    db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS chat_entry_${name} AFTER ${event} ON main.messages
      WHEN NOT EXISTS(SELECT 1 FROM chat_entries WHERE chat_id='private:'||NEW.role_id AND entry_id=${entry('NEW.')})
      BEGIN
        INSERT INTO chat_entries(chat_id,entry_id,sent_at,role_id)
        VALUES('private:'||NEW.role_id,${entry('NEW.')},
          CASE WHEN NEW.source_ordinal IS NULL AND json_extract(NEW.payload,'$.kind')='proactive'
            THEN max(coalesce(${stamp('NEW.')},CAST(unixepoch('subsec')*1000 AS INTEGER)),
              coalesce((SELECT max(sent_at) FROM chat_entries WHERE chat_id='private:'||NEW.role_id),0))
            ELSE coalesce(${stamp('NEW.')},
              CASE WHEN NEW.source_ordinal IS NOT NULL THEN NEW.ordinal ELSE CAST(unixepoch('subsec')*1000 AS INTEGER) END)
          END,NEW.role_id);
      END`);
  }
  db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS chat_entry_remove AFTER DELETE ON main.messages
    BEGIN
      DELETE FROM chat_entries WHERE chat_id='private:'||OLD.role_id AND entry_id=${entry('OLD.')}
        AND NOT EXISTS(SELECT 1 FROM conversation_parts WHERE role_id=OLD.role_id AND entry_id=${entry('OLD.')});
    END`);
}
