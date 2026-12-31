import {createHash} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {calendar} from '../core/daily-input.ts';
import {record} from './conversation-import.ts';
import {fail} from '../contracts.ts';

export type NoteKind='garden'|'desktop';
type Entry={at:number;text:string};
const week=7*86400000;
const fingerprint=(text:string)=>createHash('sha256').update(text).digest('hex');
export const noteSchema=`CREATE TABLE IF NOT EXISTS note_success(
  role_id TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, fingerprint TEXT NOT NULL,
  PRIMARY KEY(role_id,kind,at)
) STRICT;`;

// Compare copies only. Keep original punctuation, wording and language in stored notes and context.
function features(value:string){
  const words=value.normalize('NFKC').toLowerCase()
    .replace(/\b(?:a|an|the|that|this|just|really|very|your|my|please)\b/g,' ')
    .replace(/\b(?:remember|don't forget|do not forget)\b/g,'remember')
    .replace(/\b(?:lovely|beautiful|pretty)\b/g,'beautiful')
    .replace(/(?:不要忘记|别忘了|记得|记住)/g,'记得')
    .match(/[\p{L}\p{N}]+/gu)??[];
  const compact=words.join('');
  return {compact,words:new Set(words),pairs:new Set(Array.from(compact).slice(1).map((c,i)=>compact[i]+c))};
}
function overlap(a:Set<string>,b:Set<string>){
  let common=0;
  for(const item of a)if(b.has(item))common++;
  return 2*common/(a.size+b.size);
}
export function repeatedNote(text:string,recent:string[]){
  const a=features(text);
  return recent.some(previous=>{
    const b=features(previous);
    return a.compact===b.compact||Math.min(a.words.size,b.words.size)>=3&&overlap(a.words,b.words)>=0.8||
      Math.min(a.pairs.size,b.pairs.size)>=4&&overlap(a.pairs,b.pairs)>=0.76;
  });
}

export function gardenNotes(garden:unknown){
  const notes:Entry[]=[];
  if(!record(garden))return notes;
  const dream=record(garden.dream)?garden.dream:{};
  const active=record(dream.active)?dream.active:{};
  const old=record(garden.active)?garden.active.note:null;
  function add(at:unknown,text:unknown){
    if(typeof text==='string'&&text.trim()&&typeof at==='number'&&Number.isSafeInteger(at)&&at>0&&
      !notes.some(row=>row.at===at&&row.text===text))notes.push({at,text});
  }
  for(const list of [dream.recent,active.notes]){
    if(Array.isArray(list))for(const row of list)if(record(row))add(row.at,row.note);
  }
  if(record(old))add(old.at,old.text);
  return notes;
}

export class NoteWindows{
  constructor(private db:DatabaseSync,private enable:()=>void){}
  private exists(){return this.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='note_success'").get();}
  read(role:string,kind:NoteKind,zone:string,now:number){
    const db=this.db,since=now-week;
    const ledger=this.exists()?db.prepare('SELECT at,fingerprint FROM note_success WHERE role_id=? AND kind=? AND at>?')
      .all(role,kind,since) as {at:number;fingerprint:string}[]:[];
    const stored=kind==='desktop'?db.prepare(`SELECT json_extract(payload,'$.createdAt') AS at,json_extract(payload,'$.text') AS text
      FROM desktop_notes WHERE role_id=? AND deleted=0`).all(role) as Entry[]:
      gardenNotes(JSON.parse(String(db.prepare("SELECT payload FROM app_records WHERE domain='couple' AND id=? AND deleted=0").get(role)?.payload??'{}')).garden);
    // Existing archives have no success ledger. Read them in place, without backfilling.
    // Deletion must neither restore a publication slot nor expose deleted wording to a model.
    const known=new Map(ledger.map(row=>[row.fingerprint,row.at]));
    const entries=ledger.map(({at})=>({at}));
    const recent:Entry[]=[];
    for(const row of stored){
      if(typeof row.text!=='string')continue;
      const success=known.get(fingerprint(row.text));
      const at=success??row.at;
      if(!Number.isSafeInteger(at)||at<=since||at>now)continue;
      if(!success)entries.push({at});
      if(!recent.some(item=>item.at===at&&item.text===row.text))recent.push({at,text:row.text});
    }
    entries.sort((a,b)=>b.at-a.at);
    const date=calendar(zone),today=date(now).schedule;
    const count=entries.filter(e=>date(e.at).schedule===today).length;
    const available=(!entries.length||now-entries[0]!.at>=6*3600000)&&count<(kind==='desktop'?2:1);
    return {today,count,available,recent:recent.sort((a,b)=>b.at-a.at).map(e=>e.text)};
  }
  save(role:string,kind:NoteKind,zone:string,now:number,text:string){
    const {available,recent}=this.read(role,kind,zone,now);
    if(!available||repeatedNote(text,recent))return fail(409,'note_unavailable');
    if(!this.exists())this.enable();
    this.db.prepare('DELETE FROM note_success WHERE at<=?').run(now-week);
    this.db.prepare('INSERT INTO note_success VALUES(?,?,?,?)').run(role,kind,now,fingerprint(text));
  }
}
