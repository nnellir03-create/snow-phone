import {existingDatabase} from './database-path.ts';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import type {DatabaseSync} from 'node:sqlite';
import {openDatabase} from '../timed-sqlite.ts';
import {hasSalaryConflict,validSalaryCursor} from './apps-repository.ts';
import {record} from './conversation-import.ts';
import {decodeRecord} from './library-import.ts';
import {verifyLibraryBackup} from './library-backup.ts';
import {ProfileRepository,type Profile} from './profile-repository.ts';
import {ProfileService} from './profile-service.ts';

const {verify}=createRequire(import.meta.url)('../../../storage/snapshot.js') as {
  verify(input:unknown):Promise<{raw:string|null;records:unknown[];damaged:boolean}>
};
const list=(v:unknown):unknown[]=>Array.isArray(v)?v:[];
const object=(v:unknown):Profile=>record(v)?v:{};
const hash=(value:Buffer|string)=>createHash('sha256').update(value).digest('hex');
const tables=['profiles','messages','call_sessions','call_turns','memory_links','role_diaries','role_schedules',
  'calendar_events','desktop_notes','moments','moment_comments','forum_actors','forum_posts','forum_edges',
  'app_records','books','book_versions','reading_states','reading_discussions','library_archive','media_objects',
  'media_references','notes','worldbooks','worldbook_entries','worldbook_roles','shared_playlists','playlist_entries',
  'orders','order_lines','wallets','wallet_ledger','import_issues','legacy_map','operations','imports'] as const;

// Host-side only. No request can select a filesystem path or activate a candidate.
export function importCandidate(repo:ProfileRepository,input:unknown,authorize:()=>unknown){
  if(!repo.library)throw Error('Candidate requires a private media directory');
  return new ProfileService(repo).import(input,authorize,true,true,true,true,true);
}

function inventoryOf(db:DatabaseSync){
  return tables.map(table=>{
    const digest=createHash('sha256');
    let stored=0;
    for(const row of db.prepare('SELECT * FROM '+table+' ORDER BY rowid').iterate()){
      digest.update(JSON.stringify(row)+'\n');
      stored++;
    }
    return {table,stored,sha256:digest.digest('hex')};
  });
}

// Rebuild the normalized projection in an empty host-selected private scratch directory.
// This complements source checks. Repeating the importer alone cannot detect a shared mapping bug.
async function referenceInventory(input:unknown,scratch:string){
  const root=await mkdtemp(join(scratch,'verify-'));
  try{
    const filename=join(root,'snow-phone-business.sqlite3');
    const repo=new ProfileRepository(filename,join(root,'media'));
    try{await importCandidate(repo,input,()=>{});}finally{repo.close();}
    const db=openDatabase('business',filename,{readOnly:true});
    try{return inventoryOf(db);}finally{db.close();}
  }finally{await rm(root,{recursive:true,force:true});}
}

export async function auditCandidate(directory:string,input:unknown,scratch:string){
  const source=await verify(input);
  if(source.damaged||source.raw===null)throw Error('Invalid migration source');
  const data=JSON.parse(source.raw) as Profile;
  const manifest=await verifyLibraryBackup(directory);
  const baseline=await referenceInventory(input,scratch);
  const db=openDatabase('business',existingDatabase(directory),{readOnly:true});
  const blockers:string[]=[];
  try{
    const receipt=db.prepare('SELECT * FROM imports').get();
    if(!receipt||receipt.digest!==object(input).sha256||Object.values(receipt).some(value=>value===null))
      throw Error('Source or migration receipt mismatch');
    const ledger=list(object(data.wallet).ledger);
    const orders=[...list(object(data.shopping).orders),...Object.values(object(data.deliveryOrders))];
    const daily=list(data.roles).map(role=>object(object(role).chatDaily));
    const books=source.records.filter(record).filter(row=>row.recordType!=='model-output'&&!String(row.id).startsWith('progress:'));
    const progress=new Map(source.records.filter(record).map(row=>[row.id,object(row.readingState)]));
    const playlists=Object.values(object(data.sharedMusicPlaylists));
    const expected:Record<string,number>={
      profiles:list(data.roles).length+Number(data.user!==undefined),messages:list(data.messages).length,
      call_sessions:list(data.callHistory).length,call_turns:list(data.callHistory).flatMap(call=>list(object(call).turns)).length,
      role_diaries:daily.flatMap(day=>list(day.diaries)).length,role_schedules:daily.filter(day=>day.schedule).length,
      calendar_events:list(data.events).length,desktop_notes:list(data.desktopNotes).length,
      moments:list(data.posts).length,moment_comments:list(data.posts).flatMap(post=>list(object(post).comments)).length,
      forum_posts:list(object(data.forum).posts).length,books:books.length,reading_states:books.length,
      reading_discussions:books.flatMap(book=>list(progress.get('progress:'+book.id)?.discussion??book.discussion)).length,
      notes:list(data.notes).length,worldbooks:list(data.worldbooks).length,
      worldbook_entries:list(data.worldbooks).flatMap(book=>list(object(book).entries)).length,
      worldbook_roles:list(data.worldbooks).flatMap(book=>list(object(book).roles)).length,
      shared_playlists:playlists.length+Number(Array.isArray(data.musicImport)),
      playlist_entries:playlists.flatMap(row=>list(object(row).tracks)).length+list(data.musicImport).length,
      orders:orders.length,order_lines:orders.flatMap(order=>list(object(order).lines??object(order).items)).length,
      wallets:Number(data.wallet!==undefined),wallet_ledger:ledger.length
    };
    const inventory=inventoryOf(db).map((item,index)=>{
      const {table,stored}=item;
      const original=baseline[index]!;
      if(original.sha256!==item.sha256)blockers.push(table+'_digest');
      if(expected[table]!==undefined&&expected[table]!==stored)blockers.push(table+'_count');
      return {...item,source:expected[table]??null,normalized:original.stored};
    });
    const issues=db.prepare('SELECT kind,code,count(*) AS total FROM import_issues GROUP BY kind,code').all();
    if(issues.length)blockers.push('review_import_issues');
    const messages=list(data.messages);
    for(const row of db.prepare('SELECT source_ordinal,ordinal,role_id,payload FROM messages').iterate()){
      const original=object(messages[Number(row.source_ordinal)]);
      const saved=JSON.parse(String(row.payload));
      if(row.ordinal!==row.source_ordinal||original.role!==row.role_id||original.text!==saved.text||
        original.createdAt!==saved.createdAt||original.author!==saved.author)blockers.push('message_identity_or_text');
    }
    const body=db.prepare('SELECT v.id,v.utf16_length,r.payload FROM book_versions v JOIN reading_states r ON r.book_id=v.book_id AND r.version_id=v.id WHERE v.book_id=?');
    for(const book of books){
      const row=body.get(String(book.id));
      const position=progress.get('progress:'+book.id);
      if(typeof book.text!=='string'||!row||row.id!==hash(Buffer.from(book.text,'utf16le'))||
        row.utf16_length!==book.text.length||decodeRecord(String(row.payload)).anchor!==(position?.anchor??book.anchor))
        blockers.push('book_body_or_anchor');
    }
    const wallet=db.prepare("SELECT payload FROM wallets WHERE id='user'").get();
    if((record(data.wallet)&&!validSalaryCursor(data.wallet.nextSalaryMonth))||
      (wallet&&!validSalaryCursor(JSON.parse(String(wallet.payload)).nextSalaryMonth)))
      blockers.push('business_salary_cursor_missing');
    if(hasSalaryConflict(db))blockers.push('business_salary_entry_conflict');
    const balance=ledger.reduce<number>((total,item)=>total+Number(object(item).cents),0);
    const storedBalance=db.prepare('SELECT COALESCE(sum(cents),0) AS cents FROM wallet_ledger').get()?.cents;
    if(!Number.isSafeInteger(balance)||balance!==storedBalance)blockers.push('wallet_balance');
    for(const row of db.prepare('SELECT ordinal,cents,payload FROM wallet_ledger').iterate()){
      const old=object(ledger[Number(row.ordinal)]);
      const saved=JSON.parse(String(row.payload));
      if(old.cents!==row.cents||old.id!==saved.id||old.createdAt!==saved.createdAt)blockers.push('wallet_entry');
    }
    for(const row of db.prepare('SELECT ordinal,payload FROM orders').iterate()){
      const old=object(orders[Number(row.ordinal)]);
      const saved=JSON.parse(String(row.payload));
      if(old.total!==saved.total||old.createdAt!==saved.createdAt||old.roleId!==saved.roleId||
        JSON.stringify(list(old.lines??old.items).map(item=>[object(item).cents,object(item).price,object(item).qty,object(item).quantity]))!==
        JSON.stringify(list(saved.lines??saved.items).map(item=>[object(item).cents,object(item).price,object(item).qty,object(item).quantity])))blockers.push('order_snapshot');
    }
    const references=db.prepare('SELECT id,state FROM media_references').all();
    if(references.some(row=>row.state!=='published'))blockers.push('unavailable_media');
    return {generation:manifest.generation,databaseSha256:manifest.databaseSha256,version:manifest.version,sourceDigest:receipt.digest,inventory,issues,
      blockers:[...new Set(blockers)],balance,storedBalance,files:manifest.files,references:references.length,
      bytes:manifest.files.reduce((sum,file)=>sum+file.bytes,0)};
  }finally{db.close();}
}
