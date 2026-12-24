import type {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {fail} from '../contracts.ts';
import {record} from './conversation-import.ts';
import {canonical,requireWritableMessage} from './conversation-repository.ts';
import {decodeRecord,encodeRecord,fingerprint,mediaSlots,validAnchor,type BookPlan,type LibraryImport} from './library-import.ts';
import {MediaFiles,type MediaObject} from './media-files.ts';
import type {Profile} from './profile-repository.ts';

import {hasAccountHistory} from './account-history.ts';
const owners={
  profile:{table:'profiles',sub:'kind',role:"CASE WHEN kind='char' THEN id END",active:'1=1',encoded:false},
  message:{table:'messages',sub:"''",role:'role_id',active:'deleted=0',encoded:false},
  'call-session':{table:'call_sessions',sub:"''",role:'role_id',active:'1=1',encoded:false},
  'call-turn':{table:'call_turns',sub:'call_id',role:'(SELECT role_id FROM call_sessions WHERE call_sessions.id=call_id)',active:'1=1',encoded:false},
  moment:{table:'moments',sub:"''",role:'role_id',active:'deleted=0',encoded:false},
  'moment-comment':{table:'moment_comments',sub:'moment_id',role:'role_id',active:'deleted=0',encoded:false},
  'forum-post':{table:'forum_posts',sub:"''",role:"CASE WHEN author_ref LIKE 'char:%' THEN substr(author_ref,6) END",active:'1=1',encoded:false},
  'forum-actor':{table:'forum_actors',sub:"''",role:'role_id',active:'1=1',encoded:false},
  'social-record':{table:'app_records',sub:'domain',role:'role_id',active:"deleted=0 AND domain IN ('couple','keepsake')",encoded:false},
  order:{table:'orders',sub:"''",role:'role_id',active:'deleted=0',encoded:false},
  'app-record':{table:'app_records',sub:'domain',role:'role_id',active:"deleted=0 AND domain='remaining-app'",encoded:false},
  book:{table:'books',sub:"''",role:'NULL',active:'deleted=0',encoded:true},
  archive:{table:'library_archive',sub:"''",role:'NULL',active:"kind='model-output'",encoded:true}
} as const;
export type OwnerKind=keyof typeof owners;
export const ownerKinds=Object.keys(owners) as OwnerKind[];
type Owner={kind:OwnerKind;id:string;sub:string;role:string|null;rowid:number;payload:string};
type OwnerKey=Pick<Owner,'kind'|'id'|'sub'>;
type Reference={id:string;owner_kind:OwnerKind;owner_id:string;owner_sub:string;field:string;revision:number;state:string;object_id:string|null;reason:string|null;role_id:string|null};
type BookRow={id:string;revision:number;payload:string;version:string;utf16_length:number;position:string};
const marker=(id:string)=>'snow-phone-media:'+id;
const marked=(value:unknown,id:string)=>[marker(id),'nellie-media:'+id].some(key=>value===key||(record(value)&&value.base64===key));
const compatible=(value:unknown,id:string)=>record(value)&&Object.hasOwn(value,'base64')?{...value,base64:marker(id)}:marker(id);
const revision=(row:{revision:number}|undefined)=>row?.revision??0;
const editableSlots=new Set(['avatar','references','photo','image','cover','recording','generatedVoice','picture','audio','photos','images','output']);

function at(value:Profile,path:string[]){
  let current:unknown=value;
  for(const key of path){
    if(!current||typeof current!=='object'||!Object.hasOwn(current,key))return undefined;
    current=(current as Profile)[key];
  }
  return current;
}
function place(value:Profile,path:string[],payload:unknown){
  const parent=at(value,path.slice(0,-1));
  const key=path.at(-1);
  if(!parent||typeof parent!=='object'||!key||['__proto__','constructor','prototype'].includes(key))
    return fail(400,'business_media_slot_invalid');
  Object.defineProperty(parent,key,{value:payload,enumerable:true,configurable:true,writable:true});
}

export class LibraryRepository{
  readonly files:MediaFiles;
  constructor(private readonly db:DatabaseSync,private readonly transaction:<T>(run:()=>T)=>T,mediaRoot:string){
    this.files=new MediaFiles(mediaRoot);
  }

  requireActive(){
    if(!this.db.prepare('SELECT 1 FROM imports WHERE library_summary IS NOT NULL').get())return fail(409,'business_library_legacy');
  }
  private object(file:MediaObject){
    this.db.prepare('INSERT INTO media_objects(id,sha256,mime,bytes) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING')
      .run(file.id,file.sha256,file.mime,file.bytes);
  }
  registerUpload(file:MediaObject){this.requireActive();this.transaction(()=>this.object(file));return file;}
  private media(id:string):MediaObject{
    const item=this.db.prepare('SELECT * FROM media_objects WHERE id=?').get(id) as MediaObject|undefined;
    if(!item)return fail(404,'business_media_missing');
    return item;
  }
  private ownerRows(kind:OwnerKind,key?:OwnerKey){
    const config=owners[kind];
    return this.db.prepare(`SELECT rowid,id,${config.sub} AS sub,${config.role} AS role,payload
      FROM ${config.table} WHERE ${config.active}${key?` AND id=? AND ${config.sub}=?`:''}`)
      .all(...(key?[key.id,key.sub]:[])).map(row=>({...row,kind}) as Owner);
  }
  // Only reference validation and reads may see archived owners. Never pass them to writeOwner.
  private archivedOwner(key:OwnerKey){
    if(key.kind!=='message'||key.sub!==''||!hasAccountHistory(this.db))return;
    return this.db.prepare('SELECT role_id,payload FROM account_history_messages WHERE id=?').get(key.id);
  }
  private referenceOwner(ref:Reference){
    const key={kind:ref.owner_kind,id:ref.owner_id,sub:ref.owner_sub};
    const owner=this.ownerRows(key.kind,key)[0];
    if(owner)return owner;
    const history=this.archivedOwner(key);
    if(history&&history.role_id===ref.role_id)return {kind:key.kind,payload:String(history.payload)};
  }
  private parseOwner(row:Pick<Owner,'kind'|'payload'>){return owners[row.kind].encoded?decodeRecord(row.payload):JSON.parse(row.payload) as Profile;}
  private writeOwner(owner:Owner,value:Profile){
    if(owner.kind==='message')requireWritableMessage(this.db,owner.id);
    const config=owners[owner.kind];
    this.db.prepare(`UPDATE ${config.table} SET payload=? WHERE rowid=?`)
      .run(config.encoded?encodeRecord(value):JSON.stringify(value),owner.rowid);
  }
  private ownerRevision(key:OwnerKey,bump:(sql:string,...params:string[])=>void){
    if(key.kind==='book')bump('UPDATE books SET revision=revision+1 WHERE id=?',key.id);
    else if(key.kind==='profile')bump('UPDATE profiles SET revision=revision+1 WHERE id=? AND kind=?',key.id,key.sub);
    else if(key.kind==='message')bump('UPDATE messages SET revision=revision+1 WHERE id=?',key.id);
    else if(key.kind==='moment')bump('UPDATE moments SET revision=revision+1 WHERE id=?',key.id);
    else if(key.kind==='forum-post'||key.kind==='forum-actor')bump("UPDATE app_records SET revision=revision+1 WHERE domain='forum-meta' AND id='forum'");
    else if(key.kind==='order')bump('UPDATE orders SET revision=revision+1 WHERE id=?',key.id);
    else if(key.kind==='social-record'||key.kind==='app-record')bump('UPDATE app_records SET revision=revision+1 WHERE domain=? AND id=?',key.sub,key.id);
    else if(key.kind==='moment-comment')bump('UPDATE moments SET revision=revision+1 WHERE id=?',key.sub);
    else if(key.kind==='call-session'||key.kind==='call-turn')
      bump('UPDATE call_sessions SET revision=revision+1 WHERE id=?',key.kind==='call-turn'?key.sub:key.id);
  }

  private link(owner:Owner,path:string[],file:MediaObject|null,reason?:string){
    const field=JSON.stringify(path),id=fingerprint([owner.kind,owner.id,owner.sub,path]);
    let role:string|null=owner.role;
    if(role&&!this.db.prepare("SELECT 1 FROM profiles WHERE kind='char' AND id=?").get(role))role=null;
    if(file)this.object(file);
    this.db.prepare(`INSERT INTO media_references(id,owner_kind,owner_id,owner_sub,field,role_id,revision,state,object_id,reason)
      VALUES(?,?,?,?,?,?,1,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=revision+1,state=excluded.state,
      prior_objects=CASE WHEN object_id IS NOT NULL AND object_id IS NOT excluded.object_id
        THEN json_insert(prior_objects,'$[#]',object_id) ELSE prior_objects END,
      object_id=excluded.object_id,reason=excluded.reason,role_id=excluded.role_id`)
      .run(id,owner.kind,owner.id,owner.sub,field,role,file?'published':'unavailable',file?.id??null,reason??null);
    return id;
  }

  import(digest:string,plan:LibraryImport){
    const old=this.db.prepare('SELECT library_summary FROM imports WHERE digest=?').get(digest);
    if(typeof old?.library_summary==='string')return {summary:JSON.parse(old.library_summary),replayed:true};
    for(const [ordinal,book] of plan.books.entries())this.addBook(book,ordinal);
    const archive=this.db.prepare('INSERT INTO library_archive(id,ordinal,kind,role_id,payload) VALUES(?,?,?,?,?)');
    plan.archives.forEach((item,index)=>archive.run(String(item.id),index,'model-output',null,encodeRecord(item)));
    plan.annotations.forEach((item,index)=>archive.run('annotation:'+fingerprint(item.key),index,'annotation',item.role,encodeRecord(item)));
    const {imported,missing}=this.importMedia(plan,ownerKinds.filter(kind=>kind!=='order'&&kind!=='app-record'));
    const issue=this.db.prepare("INSERT INTO import_issues VALUES(?,'library',?,?,?)");
    plan.issues.forEach(({path,code,value},index)=>issue.run(digest,index,code,encodeRecord({path,value})));
    const summary={...plan.summary,mediaReferences:imported,unavailableMedia:missing,
      mediaObjects:Number(this.db.prepare('SELECT count(*) AS total FROM media_objects').get()?.total)};
    this.db.prepare('UPDATE imports SET library_summary=? WHERE digest=?').run(JSON.stringify(summary),digest);
    return {summary,replayed:false};
  }

  importAppMedia(plan:LibraryImport){return this.importMedia(plan,['order','app-record']);}

  appendArchive(operationId:string,value:Profile){
    return this.mutate(operationId,{action:'archive',value},()=>{
      if(typeof value.id!=='string'||!value.id.startsWith('model-output:')||value.recordType!=='model-output')
        return fail(400,'business_archive_invalid');
      this.db.prepare("INSERT INTO library_archive(id,ordinal,kind,payload) SELECT ?,COALESCE(MAX(ordinal),-1)+1,'model-output',? FROM library_archive")
        .run(value.id,encodeRecord(value));
      return {id:value.id};
    });
  }

  attachPageMedia(media:LibraryImport['media']){
    if(media.size)this.importMedia({media},ownerKinds);
    for(const ref of this.db.prepare("SELECT * FROM media_references WHERE state='published'").all() as Reference[]){
      const owner=this.referenceOwner(ref);
      if(!owner||!marked(at(this.parseOwner(owner),JSON.parse(ref.field)),ref.id))
        this.db.prepare("UPDATE media_references SET state='deleted',revision=revision+1 WHERE id=?").run(ref.id);
    }
  }

  private importMedia(plan:Pick<LibraryImport,'media'>,kinds:OwnerKind[]){
    let imported=0,missing=0;
    const changedOwners=new Map<string,{sql:string;params:string[]}>();
    for(const kind of kinds){
      for(const row of this.ownerRows(kind)){
        const value=this.parseOwner(row);
        let changed=false;
        for(const slot of mediaSlots(value)){
          const candidate=plan.media.get(fingerprint(slot.value));
          if(!candidate)continue;
          const id=this.link(row,slot.path,candidate.file,candidate.reason);
          if(candidate.file){imported++;place(value,slot.path,compatible(slot.value,id));changed=true;}
          else missing++;
        }
        if(changed){
          this.writeOwner(row,value);
          if(kind!=='book')this.ownerRevision(row,(sql,...params)=>changedOwners.set(JSON.stringify([sql,...params]),{sql,params}));
        }
      }
    }
    for(const {sql,params} of changedOwners.values())this.db.prepare(sql).run(...params);
    return {imported,missing};
  }

  private addBook(book:BookPlan,ordinal:number){
    this.object(book.body);
    this.db.prepare('INSERT INTO books(id,revision,ordinal,payload) VALUES(?,1,?,?)')
      .run(book.id,ordinal,encodeRecord(book.payload));
    this.db.prepare('INSERT INTO book_versions VALUES(?,?,?,?)').run(book.id,book.body.sha256,book.body.id,book.length);
    this.db.prepare('INSERT INTO reading_states(book_id,version_id,char_id,payload) VALUES(?,?,?,?)')
      .run(book.id,book.body.sha256,book.role,encodeRecord(book.progress));
    this.writeDiscussion(book.id,book.discussion);
  }
  private writeDiscussion(id:string,discussion:unknown[]){
    this.db.prepare('DELETE FROM reading_discussions WHERE book_id=?').run(id);
    const statement=this.db.prepare('INSERT INTO reading_discussions VALUES(?,?,?)');
    discussion.forEach((item,index)=>statement.run(id,index,encodeRecord(item)));
  }
  private book(id:string){
    const row=this.db.prepare(`SELECT b.id,b.revision,b.payload,s.version_id AS version,v.utf16_length,s.payload AS position
      FROM books b JOIN reading_states s ON s.book_id=b.id JOIN book_versions v ON v.book_id=b.id AND v.id=s.version_id
      WHERE b.id=? AND b.deleted=0`).get(id) as BookRow|undefined;
    if(!row)return fail(404,'business_book_missing');
    return row;
  }
  shelf(after:number,limit:number){
    this.requireActive();
    return this.db.prepare(`SELECT b.id,b.ordinal,b.revision,b.payload,s.version_id AS version,s.payload AS position
      FROM books b JOIN reading_states s ON s.book_id=b.id WHERE b.deleted=0 AND b.ordinal>? ORDER BY b.ordinal LIMIT ?`)
      .all(after,limit).map(row=>({id:row.id,ordinal:row.ordinal,revision:row.revision,version:row.version,
        book:decodeRecord(String(row.payload)),progress:decodeRecord(String(row.position))}));
  }
  readBook(id:string){
    this.requireActive();
    const row=this.book(id);
    const discussion=this.db.prepare('SELECT payload FROM reading_discussions WHERE book_id=? ORDER BY ordinal')
      .all(id).map(item=>decodeRecord(String(item.payload)));
    return {id,revision:row.revision,version:row.version,length:row.utf16_length,book:decodeRecord(row.payload),
      progress:decodeRecord(row.position),discussion};
  }
  body(id:string,version:string){
    this.requireActive();
    const active=this.book(id);
    if(active.version!==version)return fail(409,'business_book_version_conflict');
    const object=this.db.prepare('SELECT object_id FROM book_versions WHERE book_id=? AND id=?').get(id,version);
    return this.media(String(object?.object_id));
  }

  private mutate<T>(operationId:string,command:unknown,save:()=>T){
    const digest=fingerprint(canonical(command));
    return this.transaction(()=>{
      this.requireActive();
      const old=this.db.prepare('SELECT digest,result FROM operations WHERE id=?').get(operationId);
      if(old){
        if(old.digest!==digest)return fail(409,'business_operation_conflict');
        return {result:JSON.parse(String(old.result)) as T,replayed:true};
      }
      const result=save();
      this.db.prepare('INSERT INTO operations VALUES(?,?,?)').run(operationId,digest,JSON.stringify(result));
      return {result,replayed:false};
    });
  }

  createBook(operationId:string,id:string,book:Profile,body:MediaObject){
    return this.mutate(operationId,{action:'library-create',id,book,body},()=>{
      if(this.db.prepare('SELECT 1 FROM books WHERE id=?').get(id))return fail(409,'business_book_exists');
      if(book.chapters!==undefined&&(!Array.isArray(book.chapters)||book.chapters.some(item=>
        !record(item)||!validAnchor(item.offset,body.bytes/2))))return fail(400,'business_book_anchor_invalid');
      const ordinal=Number(this.db.prepare('SELECT COALESCE(MAX(ordinal),-1)+1 AS next FROM books').get()?.next);
      this.addBook({id,payload:{...book,id},body,length:body.bytes/2,progress:{anchor:0,progress:0,charId:''},role:null,discussion:[]},ordinal);
      return this.readBook(id);
    });
  }
  updateReading(operationId:string,id:string,expected:number,version:string,position:Profile,discussion?:unknown[]){
    return this.mutate(operationId,{action:'library-progress',id,expected,version,position,discussion},()=>{
      const row=this.book(id);
      if(row.revision!==expected||row.version!==version)return fail(409,'business_book_version_conflict');
      const next={...decodeRecord(row.position),...position};
      if(!validAnchor(next.anchor,row.utf16_length)||Object.hasOwn(position,'discussion')||
        (next.progress!==undefined&&(typeof next.progress!=='number'||next.progress<0||next.progress>1))||
        (next.finished!==undefined&&typeof next.finished!=='boolean')||
        (discussion?.some(item=>!record(item)||!validAnchor(item.anchor,row.utf16_length))))
        return fail(400,'business_book_anchor_invalid');
      const role=typeof next.charId==='string'&&next.charId?next.charId:null;
      if(role&&!this.db.prepare("SELECT 1 FROM profiles WHERE kind='char' AND id=?").get(role))return fail(400,'business_reading_role_invalid');
      this.db.prepare('UPDATE reading_states SET payload=?,char_id=? WHERE book_id=?').run(encodeRecord(next),role,id);
      if(discussion)this.writeDiscussion(id,discussion);
      this.db.prepare('UPDATE books SET revision=revision+1 WHERE id=?').run(id);
      return this.readBook(id);
    });
  }
  deleteBook(operationId:string,id:string,expected:number){
    return this.mutate(operationId,{action:'library-delete',id,expected},()=>{
      if(this.book(id).revision!==expected)return fail(409,'business_revision_conflict');
      const previous=this.readBook(id);
      this.db.prepare('DELETE FROM reading_states WHERE book_id=?').run(id);
      this.db.prepare("UPDATE media_references SET state='deleted',revision=revision+1 WHERE owner_kind='book' AND owner_id=?").run(id);
      this.db.prepare('UPDATE books SET deleted=1,revision=revision+1 WHERE id=?').run(id);
      return {id,deleted:true,revision:expected+1,deletedReading:previous.progress,discussion:previous.discussion};
    });
  }

  uploadedBook(id:string){
    this.requireActive();
    const item=this.media(id);
    if(!item.mime.startsWith('text/'))return fail(400,'business_book_body_invalid');
    return item;
  }
  uploadedMedia(id:string){
    this.requireActive();
    const item=this.media(id);
    if(item.mime.startsWith('text/'))return fail(400,'business_media_slot_invalid');
    return item;
  }
  setReference(operationId:string,key:OwnerKey,field:string[],expected:number,file:MediaObject){
    const objectId=file.id;
    return this.mutate(operationId,{action:'library-reference',key,field,expected,objectId},()=>{
      const row=this.ownerRows(key.kind,key)[0];
      if(!row)return fail(404,'business_media_owner_missing');
      const existing=this.db.prepare('SELECT * FROM media_references WHERE id=?').get(fingerprint([key.kind,key.id,key.sub,field])) as Reference|undefined;
      if(revision(existing)!==expected)return fail(409,'business_revision_conflict');
      const leaf=field.at(-1)??'';
      const slot=editableSlots.has(leaf)?leaf:/^\d+$/.test(leaf)?field.at(-2):undefined;
      if(key.kind==='archive'||!slot||!editableSlots.has(slot)||field.some(part=>['__proto__','constructor','prototype'].includes(part))||
        (['recording','generatedVoice','audio'].includes(slot)?!file.mime.startsWith('audio/'):!file.mime.startsWith('image/')))
        return fail(400,'business_media_slot_invalid');
      const value=this.parseOwner(row);
      if(key.kind==='message'&&value.revoked)return fail(404,'business_media_owner_missing');
      const current=at(value,field);
      if(existing?.state==='published'&&!marked(current,existing.id))return fail(409,'business_media_reference_stale');
      if(!existing&&current!==undefined&&current!==''&&!mediaSlots(value).some(slot=>JSON.stringify(slot.path)===JSON.stringify(field)))
        return fail(400,'business_media_slot_invalid');
      const id=this.link(row,field,file);
      place(value,field,compatible(current,id));
      this.writeOwner(row,value);
      this.ownerRevision(key, (sql,...params)=>this.db.prepare(sql).run(...params));
      return {id,revision:expected+1,objectId};
    });
  }
  private reference(id:string,access:'read'|'audit'='read'){
    const ref=this.db.prepare('SELECT * FROM media_references WHERE id=?').get(id) as Reference|undefined;
    if(!ref)return fail(404,'business_media_reference_missing');
    const owner=this.referenceOwner(ref);
    if(!owner||ref.state==='deleted')return fail(404,'business_media_reference_missing');
    const profile=this.parseOwner(owner);
    if(access==='read'&&owner.kind==='message'&&profile.revoked)return fail(404,'business_media_reference_missing');
    if(ref.state==='published'&&!marked(at(profile,JSON.parse(ref.field)),id))
      return fail(404,'business_media_reference_missing');
    return ref;
  }
  references(key:OwnerKey){
    this.requireActive();
    const owner=this.ownerRows(key.kind,key)[0]??this.archivedOwner(key);
    if(!owner||key.kind==='message'&&JSON.parse(String(owner.payload)).revoked)return fail(404,'business_media_owner_missing');
    const rows=this.db.prepare(`SELECT * FROM media_references WHERE owner_kind=? AND owner_id=? AND owner_sub=?
      ORDER BY field`).all(key.kind,key.id,key.sub) as Reference[];
    return rows.map(row=>({id:row.id,field:JSON.parse(row.field),revision:row.revision,state:row.state,reason:row.reason}));
  }
  describe(id:string){
    this.requireActive();
    const row=this.reference(id);
    return {id,revision:row.revision,state:row.state,reason:row.reason,role:row.role_id,
      digest:row.state==='published'?this.publishedMedia(row).sha256:undefined};
  }
  // Integrity checks include withdrawn records but never expose their media.
  verifyPublishedReference(id:string){
    this.requireActive();
    this.publishedMedia(this.reference(id,'audit'));
  }
  content(id:string){
    this.requireActive();
    return this.publishedMedia(this.reference(id));
  }
  private publishedMedia(ref:Reference){
    if(ref.state!=='published'||!ref.object_id)return fail(410,'business_media_missing');
    return this.media(ref.object_id);
  }
  archive(after:number,limit:number){
    this.requireActive();
    return this.db.prepare("SELECT ordinal,payload FROM library_archive WHERE kind='model-output' AND ordinal>? ORDER BY ordinal LIMIT ?")
      .all(after,limit).map(item=>({ordinal:item.ordinal,record:decodeRecord(String(item.payload)),encoded:JSON.parse(String(item.payload))}));
  }
  annotations(role:string,after:number,limit:number){
    this.requireActive();
    return this.db.prepare("SELECT ordinal,payload FROM library_archive WHERE kind='annotation' AND role_id=? AND ordinal>? ORDER BY ordinal LIMIT ?")
      .all(role,after,limit).map(row=>({ordinal:row.ordinal,...decodeRecord(String(row.payload))}));
  }
  async inventory(){
    const physical=await this.files.inventory();
    const referenced=new Set(this.db.prepare(`SELECT o.sha256 FROM media_objects o WHERE EXISTS
      (SELECT 1 FROM media_references r WHERE r.object_id=o.id OR o.id IN (SELECT value FROM json_each(r.prior_objects))) OR EXISTS
      (SELECT 1 FROM book_versions b WHERE b.object_id=o.id)`).all().map(row=>row.sha256));
    return {...physical,unlinked:physical.published.filter(hash=>!referenced.has(hash))};
  }
}
