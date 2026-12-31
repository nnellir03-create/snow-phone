import type {DatabaseSync} from 'node:sqlite';
import {decodeRecord,encodeRecord} from '../business/library-import.ts';
import {memoryTables} from '../memory/schema.ts';

type Mark={authorRole:string;start:number;end:number};
function removeAppends(note:{signedAppends?:Mark[];body:string},role:string){
  const marks=note.signedAppends;
  if(!marks?.some(m=>m.authorRole===role))return false;
  let offset=0,end=0;
  note.signedAppends=marks.flatMap(mark=>{
    if(!Number.isInteger(mark.start)||!Number.isInteger(mark.end)||mark.start<=end||mark.end<mark.start||
      mark.end>note.body.length+offset)throw Error('Invalid note attribution');
    end=mark.end;
    const start=mark.start-offset,stop=mark.end-offset;
    if(mark.authorRole!==role)return [{...mark,start,end:stop}];
    const cut=note.body[start-1]==='\n'?start-1:start;
    note.body=note.body.slice(0,cut)+note.body.slice(stop);
    offset+=stop-cut;
    return [];
  });
  return true;
}

// Operate only on an isolated candidate. A failed integrity check discards the entire candidate.
export function clearInteractions(db:DatabaseSync,role:string,requests:Set<string>){
  const exists=(table:string)=>db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table);
  const run=(sql:string,...args:string[])=>db.prepare(sql).run(...args);
  const actor='char:'+role;
  if(!db.prepare("SELECT 1 FROM profiles WHERE kind='char' AND id=?").get(role))throw Error('Unknown character');
  db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE; PRAGMA defer_foreign_keys=ON');
  try{
    run(`DELETE FROM wallet_ledger WHERE json_extract(payload,'$.orderId') IN (SELECT id FROM orders WHERE role_id=?)
      OR id IN (SELECT domain||':'||id FROM orders WHERE role_id=?)`,role,role);
    for(const table of [...memoryTables,'chat_entries','memory_links','call_sessions','account_message_origins','messages','account_history_messages','role_diaries','role_schedules',
      'calendar_events','desktop_notes','note_success','app_records','shared_playlists','orders','wallets']){
      if(exists(table))run('DELETE FROM '+table+' WHERE role_id=?',role);
    }
    for(const table of ['role_game_matches','amber_sessions','amber_events','amber_operations','amber_state']){
      if(exists(table))run('DELETE FROM '+table+' WHERE role=?',role);
    }
    db.exec(`DELETE FROM call_turns WHERE call_id NOT IN (SELECT id FROM call_sessions);
      DELETE FROM playlist_entries WHERE owner_id NOT IN (SELECT id FROM shared_playlists);
      DELETE FROM order_lines WHERE owner_id NOT IN (SELECT id FROM orders);
      DELETE FROM wallet_ledger WHERE owner_id NOT IN (SELECT id FROM wallets);`);
    run(`DELETE FROM wallet_ledger WHERE json_extract(payload,'$.role')=? OR json_extract(payload,'$.roleId')=?
      OR json_extract(payload,'$.roleFunds.role')=?`,role,role,role);
    run(`UPDATE profiles SET revision=revision+1,payload=json_remove(payload,'$.chatInsights','$.chatDaily','$.chatSummary',
      '$.lastMessage','$.unread','$.lastRead','$.chatMemory') WHERE kind='char' AND id=?`,role);
    run("DELETE FROM notes WHERE role_id=? OR json_extract(payload,'$.authorRole')=?",role,role);
    for(const row of db.prepare("SELECT id,payload FROM notes WHERE json_type(payload,'$.signedAppends')='array'").all()){
      const note=JSON.parse(String(row.payload));
      if(removeAppends(note,role))run('UPDATE notes SET payload=?,revision=revision+1 WHERE id=?',JSON.stringify(note),String(row.id));
    }
    // A surviving comment must not inherit the deleted author's name or quote.
    run('DELETE FROM moment_comments WHERE role_id=?',role);
    db.exec(`UPDATE moment_comments SET parent_id=NULL,payload=json_remove(payload,'$.replyTo')
      WHERE parent_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM moment_comments p
        WHERE p.moment_id=moment_comments.moment_id AND p.id=moment_comments.parent_id);`);
    run('DELETE FROM moments WHERE role_id=? AND NOT EXISTS(SELECT 1 FROM moment_comments WHERE moment_id=moments.id)',role);
    run(`UPDATE moments SET role_id=NULL,revision=revision+1,
      payload=json_object('id',id,'text','','visibility','private','removedAuthor',json('true')) WHERE role_id=?`,role);
    for(const row of db.prepare(`SELECT id,payload FROM moments
      WHERE json_type(payload,'$.audience')='array' OR json_type(payload,'$.mentions')='array'`).all()){
      const post=JSON.parse(String(row.payload));
      let changed=false;
      for(const field of ['audience','mentions']){
        const ids=post[field];
        if(!Array.isArray(ids)||!ids.includes(role))continue;
        post[field]=ids.filter(id=>id!==role);
        changed=true;
      }
      if(changed){
        if(post.visibility==='partial'&&!post.audience?.length)post.visibility='private';
        run('UPDATE moments SET payload=?,revision=revision+1 WHERE id=?',JSON.stringify(post),String(row.id));
      }
    }
    run(`DELETE FROM forum_edges WHERE owner_ref=? OR target_actor_id=? OR (kind='following' AND target_ref=?)
      OR target_post_id IN (SELECT id FROM forum_posts WHERE author_ref=?)`,actor,actor,actor,actor);
    run('DELETE FROM forum_posts WHERE author_ref=? OR actor_id=?',actor,actor);
    db.exec(`UPDATE forum_posts SET parent_id=NULL,payload=json_remove(payload,'$.parent') WHERE parent_id NOT IN (SELECT id FROM forum_posts);
      UPDATE forum_posts SET repost_id=NULL,payload=json_remove(payload,'$.repostOf') WHERE repost_id NOT IN (SELECT id FROM forum_posts);`);
    run('DELETE FROM forum_actors WHERE role_id=?',role);
    for(const row of db.prepare("SELECT id,domain,payload FROM app_records WHERE domain IN ('remaining-app','social-settings','forum-meta')").all()){
      const value=JSON.parse(String(row.payload));
      if(!value||typeof value!=='object')continue;
      if(['inspectedPhones','inspectCards','inspectLikes','deliveryNames'].includes(String(row.id)))delete value[role];
      if(row.id==='inspectSent')for(const key of Object.keys(value)){
        if(key.startsWith('['+JSON.stringify(role)+','))delete value[key];
      }
      if(row.id==='shopping'){
        for(const field of ['addresses','recommendations'])if(value[field]){
          delete value[field][role];delete value[field][actor];
        }
        if(value.recipientId===actor)delete value.recipientId;
      }
      for(const field of ['togetherRoleId','coupleDesktopRoleId'])if(value[field]===role)delete value[field];
      if(JSON.stringify(value)!==row.payload)run('UPDATE app_records SET payload=?,revision=revision+1 WHERE domain=? AND id=?',
        JSON.stringify(value),String(row.domain),String(row.id));
    }
    for(const row of db.prepare('SELECT rowid,payload FROM reading_discussions').all()){
      if(decodeRecord(String(row.payload)).charId===role)db.prepare('DELETE FROM reading_discussions WHERE rowid=?').run(row.rowid);
    }
    for(const row of db.prepare('SELECT book_id,payload FROM reading_states WHERE char_id=?').all(role)){
      run('UPDATE reading_states SET char_id=NULL,payload=? WHERE book_id=?',
        encodeRecord({...decodeRecord(String(row.payload)),charId:''}),String(row.book_id));
    }
    for(const row of db.prepare('SELECT id,role_id,payload FROM library_archive').all()){
      const entry=decodeRecord(String(row.payload));
      if(row.role_id===role||entry.roleId===role||entry.charId===role||requests.has(String(entry.requestId)))
        run('DELETE FROM library_archive WHERE id=?',String(row.id));
    }
    run(`DELETE FROM media_references WHERE (role_id=? AND owner_kind!='profile')
      OR (owner_kind='archive' AND owner_id NOT IN (SELECT id FROM library_archive))`,role);
    db.exec(`DELETE FROM media_objects WHERE id NOT IN (SELECT object_id FROM book_versions)
      AND id NOT IN (SELECT object_id FROM media_references WHERE object_id IS NOT NULL)
      AND id NOT IN (SELECT value FROM media_references,json_each(prior_objects));
      DELETE FROM operations; COMMIT`);
  }catch(error){if(db.isTransaction)db.exec('ROLLBACK');throw error;}
}
