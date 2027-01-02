import {gardenNotes} from './note-window.ts';
import type {LifeRepository} from './life-repository.ts';
import {readSnapshot,applyOperation,canonical,canonicalDigest} from './operation.ts';
import {toolSettings} from './apps-schema.ts';
import type {DatabaseSync} from 'node:sqlite';
import {hasAccountHistory} from './account-history.ts';
import {fail} from '../contracts.ts';
import type {ConversationRepository} from './conversation-repository.ts';
import {record,validId} from './conversation-import.ts';
import {planForum,planMoment,type ForumPlan,type Moment,type SocialPlan,type SocialRecord} from './social-import.ts';
import type {Profile} from './profile-repository.ts';

// Recheck the same durable scope both at dispatch and in the SQLite write transaction.
export function forumAuthorEnabled(db:DatabaseSync,role:string){
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='role_app_grants'").get()&&
    db.prepare("SELECT 1 FROM role_app_grants g JOIN profiles p ON g.role=p.id WHERE p.kind='char' AND g.role=? AND g.scope='forum.use'").get(role)&&
    db.prepare(`SELECT 1 ${toolSettings}`).get());
}

type Row={id:string;ordinal:number;revision:number;legacy_id:string|null;role_id:string|null;payload:string;deleted:number;source_message_id?:string|null};
type CommentRow=Row&{parent_id:string|null};
type ForumRow=Row&{parent_id:string|null;repost_id:string|null};
type ForumActorRow=Row&{kind:'self'|'char'|'people'};
type ForumEdgeRow={owner_ref:string;kind:'following'|'likes'|'reposts'|'votes';target_ref:string;target_post_id:string|null;ordinal:number;ambiguous:number;payload:string};
type MomentWrite={action:'save'|'delete'|'like'|'comment'|'remove-comment';id:string;expectedRevision:number;
  value?:Profile;commentId?:string;parentId?:string;role?:string;enabled?:boolean};
type RecordWrite={domain:SocialRecord['domain'];role:string|null;id:string;expectedRevision:number;value?:Profile;remove?:boolean};
export type ForumWrite={expectedRevision:number;value:Profile;share?:{role:string;id:string;message:Profile}};

const payload=(row:Row)=>JSON.parse(row.payload) as Profile;
const view=(row:Row)=>({id:row.id,role:row.role_id,revision:row.revision,payload:payload(row)});

export class SocialRepository{
  constructor(private readonly db:DatabaseSync,private readonly transaction:<T>(run:()=>T)=>T,
    private readonly conversations:ConversationRepository,private readonly life:LifeRepository){}

  private role(id:unknown){
    return validId(id)&&this.db.prepare("SELECT 1 FROM profiles WHERE kind='char' AND id=?").get(id)?id:undefined;
  }

  private ready(){
    if(!this.db.prepare('SELECT 1 FROM imports WHERE social_summary IS NOT NULL').get())
      return fail(409,'business_social_legacy');
  }

  import(digest:string,plan:SocialPlan){
    const previous=this.db.prepare('SELECT social_summary FROM imports WHERE digest=?').get(digest);
    if(typeof previous?.social_summary==='string')return {summary:JSON.parse(previous.social_summary),replayed:true};
    for(const row of plan.moments)this.insertMoment(row);
    if(plan.forum){
      this.insertRecord({domain:'forum-meta',id:'forum',role:null,key:'forum',payload:plan.forum.meta},0);
      this.writeForum(plan.forum);
    }
    for(const [ordinal,row] of plan.records.entries())this.insertRecord(row,ordinal,true);
    const issue=this.db.prepare("INSERT INTO import_issues VALUES(?,'social',?,?,?)");
    plan.issues.forEach(({path,code,value},index)=>issue.run(digest,index,code,JSON.stringify({path,value})));
    this.db.prepare('UPDATE imports SET social_summary=? WHERE digest=?').run(JSON.stringify(plan.summary),digest);
    return {summary:plan.summary,replayed:false};
  }

  private insertMoment(row:Moment){
    this.db.prepare('INSERT INTO moments(id,role_id,ordinal,revision,legacy_id,payload) VALUES(?,?,?,1,?,?)')
      .run(row.id,row.role,row.ordinal,row.legacyId,JSON.stringify(row.payload));
    const insert=this.db.prepare(`INSERT INTO moment_comments(moment_id,id,parent_id,role_id,ordinal,legacy_id,payload)
      VALUES(?,?,?,?,?,?,?)`);
    for(const comment of row.comments)
      insert.run(row.id,comment.id,comment.parent,comment.role,comment.ordinal,comment.legacyId,JSON.stringify(comment.payload));
  }

  private appRecord(domain:string,id:string){
    return this.db.prepare('SELECT * FROM app_records WHERE domain=? AND id=?').get(domain,id) as Row|undefined;
  }

  private sourceMessage(role:string,key:string,imported:boolean,photoSourceId?:unknown){
    if(!imported&&typeof photoSourceId==='string'){
      const row=this.db.prepare("SELECT payload FROM messages WHERE role_id=? AND id=? AND author='user' AND deleted=0 AND replaced_by_attempt IS NULL").get(role,photoSourceId);
      if(!row)return null;
      const message=JSON.parse(String(row.payload));
      const index=Array.isArray(message.bubbleIds)?message.bubbleIds.indexOf(key):-1;
      return !message.revoked&&index>=0&&message.attachments?.[index]?.photo?photoSourceId:null;
    }
    const rows=imported?this.db.prepare(`SELECT id FROM messages WHERE role_id=?
      AND (legacy_id=? OR (legacy_id IS NULL AND id=?)) LIMIT 2`).all(role,JSON.stringify(key),key):
      this.db.prepare('SELECT id FROM messages WHERE role_id=? AND id=? AND deleted=0').all(role,key);
    return rows.length===1?String(rows[0]?.id):null;
  }

  private insertRecord(row:Omit<SocialRecord,'domain'>&{domain:SocialRecord['domain']|'forum-meta'},ordinal:number,imported=false){
    const source=row.domain==='keepsake'&&row.role?this.sourceMessage(row.role,row.key,imported,row.payload.photoSourceId):null;
    this.db.prepare(`INSERT INTO app_records(domain,id,role_id,ordinal,revision,legacy_id,payload,source_message_id)
      VALUES(?,?,?,?,1,?,?,?)`).run(row.domain,row.id,row.role,ordinal,JSON.stringify(row.key),JSON.stringify(row.payload),source);
  }

  private writeForum(plan:ForumPlan){
    this.db.exec('DELETE FROM forum_edges; DELETE FROM forum_posts; DELETE FROM forum_actors;');
    const actorIds=new Set(plan.actors.map(actor=>actor.id));
    const postIds=new Set(plan.posts.map(post=>post.id));
    const actor=this.db.prepare('INSERT INTO forum_actors(id,kind,role_id,ordinal,payload) VALUES(?,?,?,?,?)');
    plan.actors.forEach((item,index)=>actor.run(item.id,item.kind,item.role,index,JSON.stringify(item.payload)));
    const post=this.db.prepare(`INSERT INTO forum_posts(id,author_ref,actor_id,parent_id,repost_id,ordinal,legacy_id,payload)
      VALUES(?,?,?,?,?,?,?,?)`);
    for(const item of plan.posts)post.run(item.id,item.author,item.author&&actorIds.has(item.author)?item.author:null,
      item.parent,item.repost,item.ordinal,item.legacyId,JSON.stringify(item.payload));
    const edge=this.db.prepare(`INSERT INTO forum_edges(owner_ref,owner_id,kind,target_ref,target_actor_id,target_post_id,ordinal,payload,ambiguous)
      VALUES(?,?,?,?,?,?,?,?,?)`);
    for(const item of plan.edges)edge.run(item.owner,actorIds.has(item.owner)?item.owner:null,item.kind,item.target,
      item.kind==='following'&&actorIds.has(item.target)?item.target:null,
      item.post&&postIds.has(item.post)?item.post:null,item.ordinal,JSON.stringify(item.value),item.ambiguous?1:0);
  }

  private forum(){
    const meta=this.appRecord('forum-meta','forum');
    if(!meta)return {revision:0,value:null};
    const data=payload(meta);
    const people:Profile=Object.create(null),charActors:Record<string,Profile>=Object.create(null);
    const following:string[]=[],likes:Profile=Object.create(null),reposts:Profile=Object.create(null),votes:Profile=Object.create(null);
    const actors=this.db.prepare('SELECT * FROM forum_actors ORDER BY ordinal').all() as ForumActorRow[];
    let profile:unknown=data.profile;
    for(const row of actors){
      if(row.kind==='self')profile=payload(row);
      else if(row.kind==='people')people[row.id]=payload(row);
      else charActors[row.id]={profile:{},operations:{},...payload(row),following:Object.create(null),likes:Object.create(null),
        reposts:Object.create(null),votes:Object.create(null)};
    }
    const edges=this.db.prepare('SELECT * FROM forum_edges ORDER BY owner_ref,kind,ordinal').all() as ForumEdgeRow[];
    for(const edge of edges){
      if(edge.ambiguous)continue;
      const value:unknown=JSON.parse(edge.payload);
      if(edge.owner_ref==='self'){
        if(edge.kind==='following')following.push(edge.target_ref);
        else ({likes,reposts,votes})[edge.kind][edge.target_ref]=value;
      }else{
        const target=charActors[edge.owner_ref]?.[edge.kind];
        if(record(target))target[edge.target_ref]=value;
      }
    }
    const posts=(this.db.prepare('SELECT * FROM forum_posts ORDER BY ordinal,id').all() as ForumRow[]).map(row=>{
      const value=payload(row);
      delete value.parent;
      delete value.repostOf;
      return {...value,id:row.id,...(row.parent_id&&{parent:row.parent_id}),...(row.repost_id&&{repostOf:row.repost_id})};
    });
    return {revision:meta.revision,value:{...data,profile,people,charActors,following,likes,reposts,
      ...(Object.keys(votes).length&&{votes}),posts} as Profile};
  }

  private visible(post:Row,role?:string){
    if(!role||role===post.role_id)return true;
    const {visibility,audience}=payload(post);
    return visibility===undefined||visibility===''||visibility==='public'||(visibility==='partial'&&Array.isArray(audience)&&audience.includes(role));
  }

  private moment(row:Row){
    const comments=(this.db.prepare(`SELECT * FROM moment_comments WHERE moment_id=? AND deleted=0 ORDER BY ordinal,id`)
      .all(row.id) as CommentRow[]).map(value=>({...payload(value),id:value.id,...(value.parent_id&&{replyTo:value.parent_id})}));
    return {...view(row),payload:{...payload(row),id:row.id,comments}};
  }

  reels(){
    this.ready();
    return (this.db.prepare("SELECT * FROM app_records WHERE domain='reel-save' AND deleted=0 ORDER BY ordinal,id")
      .all() as Row[]).map(view);
  }
  read(role?:string,area:'all'|'forum'|'garden'='all',desktop=false){
    return readSnapshot(this.db,()=>{
      this.ready();
      if(role!==undefined&&!this.role(role))return fail(404,'business_role_missing');
      const forum=area==='garden'?undefined:this.forum();
      const moments=area==='all'?(this.db.prepare('SELECT * FROM moments WHERE deleted=0 ORDER BY ordinal,id').all() as Row[])
        .filter(row=>this.visible(row,role)).map(row=>this.moment(row)):undefined;
      const couples=area==='forum'?undefined:(role===undefined
        ?this.db.prepare("SELECT * FROM app_records WHERE domain='couple' AND deleted=0 ORDER BY ordinal,id").all()
        :this.db.prepare("SELECT * FROM app_records WHERE domain='couple' AND id=? AND deleted=0").all(role) as unknown as Row[])
        .map(row=>view(row as Row));
      const source=area==='all'&&hasAccountHistory(this.db)?
        this.db.prepare('SELECT id FROM account_history_messages WHERE role_id=? AND keepsake_id=?'):undefined;
      const keepsakes=area==='all'?(role===undefined
        ?this.db.prepare("SELECT * FROM app_records WHERE domain='keepsake' AND deleted=0 ORDER BY ordinal,id").all()
        :this.db.prepare("SELECT * FROM app_records WHERE domain='keepsake' AND role_id=? AND deleted=0 ORDER BY ordinal,id").all(role))
        .map(item=>{
          const row=item as Row;
          return {...view(row),id:JSON.parse(row.legacy_id??'null'),sourceMessageId:row.source_message_id??source?.get(row.role_id,row.id)?.id??null};
        }):undefined;
      const settings=area==='all'&&!role?this.appRecord('social-settings','selection'):undefined;
      const reels=area==='all'&&!role&&!desktop?this.reels():undefined;
      // A new favorite of the same message must still match the last deletion revision.
      const removed=area==='all'&&role===undefined?this.db.prepare(
        "SELECT legacy_id,role_id,revision FROM app_records WHERE domain='keepsake' AND deleted=1"
      ).all().map(row=>({id:JSON.parse(String(row.legacy_id)),role:row.role_id,revision:row.revision})):[];
      return {forum,moments,couples,keepsakes,settings:settings&&!settings.deleted?view(settings):undefined,reels,
        ...(removed.length?{removedKeepsakes:removed}:{})};
    });
  }

  private mutate<T>(operationId:string,kind:string,command:unknown,save:()=>T){
    const digest=canonicalDigest({kind,command});
    return this.transaction(()=>{
      this.ready();
      return applyOperation(this.db,operationId,digest,save);
    });
  }

  saveMoment(operationId:string,command:MomentWrite){
    return this.mutate(operationId,'moment',command,()=>{
      const {action,id,expectedRevision,role,commentId,parentId,enabled,value}=command;
      const row=this.db.prepare('SELECT * FROM moments WHERE id=?').get(id) as Row|undefined;
      if((row?.revision??0)!==expectedRevision)return fail(409,'business_revision_conflict');
      if(row?.deleted||(action!=='save'&&!row))return fail(404,'business_moment_missing');
      if(role&&(!this.role(role)||(row&&!this.visible(row,role))))return fail(403,'business_moment_hidden');
      if(role&&action!=='comment'&&((row&&row.role_id!==role)||(!row&&value?.author!==role)))
        return fail(403,'business_moment_author_invalid');
      if(action==='save'){
        const previous=row?payload(row):{};
        if(!value||Object.hasOwn(value,'comments')||(row&&Object.hasOwn(value,'author')&&value.author!==previous.author))
          return fail(400,'business_moment_invalid');
        const draft={...previous,...value,id};
        this.validateMoment(draft);
        if(!row){
          const ordinal=Number(this.db.prepare('SELECT COALESCE(MAX(ordinal),-1)+1 AS next FROM moments').get()?.next);
          const next=planMoment(draft,ordinal,id,null,author=>this.role(author),[]);
          if(!next)return fail(400,'business_moment_author_invalid');
          this.insertMoment(next);
        }else this.db.prepare('UPDATE moments SET revision=revision+1,payload=? WHERE id=?').run(JSON.stringify(draft),id);
      }else if(row){
        if(action==='delete'){
          this.db.prepare('UPDATE moments SET deleted=1,revision=revision+1 WHERE id=?').run(id);
          this.db.prepare('UPDATE moment_comments SET deleted=1 WHERE moment_id=?').run(id);
          return {id,deleted:true,revision:expectedRevision+1};
        }
        if(action==='like'){
          if(typeof enabled!=='boolean')return fail(400,'business_moment_invalid');
          this.db.prepare('UPDATE moments SET payload=? WHERE id=?').run(JSON.stringify({...payload(row),liked:enabled}),id);
        }else if(action==='comment'&&commentId&&value&&typeof value.text==='string'&&value.text.trim()){
          if(this.db.prepare('SELECT 1 FROM moment_comments WHERE moment_id=? AND id=?').get(id,commentId))
            return fail(409,'business_moment_comment_exists');
          if(parentId&&!this.db.prepare('SELECT 1 FROM moment_comments WHERE moment_id=? AND id=? AND deleted=0').get(id,parentId))
            return fail(404,'business_moment_comment_missing');
          const ordinal=Number(this.db.prepare(`SELECT COALESCE(MAX(ordinal),-1)+1 AS next FROM moment_comments
            WHERE moment_id=?`).get(id)?.next);
          this.db.prepare(`INSERT INTO moment_comments(moment_id,id,parent_id,role_id,ordinal,payload)
            VALUES(?,?,?,?,?,?)`).run(id,commentId,parentId??null,role??null,ordinal,
              JSON.stringify({...value,id:commentId,author:role,replyTo:parentId}));
        }else if(action==='remove-comment'&&commentId){
          if(!this.db.prepare('UPDATE moment_comments SET deleted=1 WHERE moment_id=? AND id=? AND deleted=0').run(id,commentId).changes)
            return fail(404,'business_moment_comment_missing');
        }else return fail(400,'business_moment_invalid');
        this.db.prepare('UPDATE moments SET revision=revision+1 WHERE id=?').run(id);
      }
      return this.moment(this.db.prepare('SELECT * FROM moments WHERE id=?').get(id) as Row);
    });
  }

  private validateMoment(value:Profile){
    if(value.visibility!==undefined&&!['public','private','partial'].includes(String(value.visibility)))
      return fail(400,'business_moment_visibility_invalid');
    const audience=value.audience??[];
    const mentions=value.mentions??[];
    if(!Array.isArray(audience)||!Array.isArray(mentions)||[...audience,...mentions].some(role=>!this.role(role))||
      (value.visibility==='partial'&&audience.length===0)||
      mentions.some(role=>role!==value.author&&(value.visibility==='private'||(value.visibility==='partial'&&!audience.includes(role)))))
      return fail(400,'business_moment_audience_invalid');
  }

  saveForum(operationId:string,command:ForumWrite,tool?:{role:string;turnId:string;args:Profile}){
    return this.mutate(operationId,'forum',{command,tool},()=>{
      const existing=this.forum(), prior=existing.value;
      const {value,expectedRevision,share}=command;
      if(existing.revision!==expectedRevision)return fail(409,'business_revision_conflict');
      if(tool)this.validateForumTool(prior,value,tool,share);
      const issues:SocialPlan['issues']=[];
      const plan=planForum(value,operationId,id=>this.role(id),issues);
      const previousPosts=Array.isArray(prior?.posts)?prior.posts.filter(record):[];
      const nextIds=new Set(plan.posts.map(item=>item.id));
      const dropped=new Set(previousPosts.flatMap(post=>validId(post.id)&&!nextIds.has(post.id)?[post.id]:[]));
      const descendants=new Map<string,string[]>();
      for(const post of previousPosts){
        if(!validId(post.parent)||!validId(post.id))continue;
        const children=descendants.get(post.parent)??[];
        children.push(post.id);
        descendants.set(post.parent,children);
      }
      for(const id of dropped)for(const child of descendants.get(id)??[])dropped.add(child);
      if(issues.some(issue=>!['unresolved_forum_parent','unresolved_forum_repost'].includes(issue.code)))
        return fail(400,'business_forum_invalid');
      const oldPosts=new Map(previousPosts.map(item=>[item.id,item]));
      if(!tool&&this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='role_app_grants'").get()){
        const authored=plan.posts.filter(p=>p.author?.startsWith('char:')&&p.author!==oldPosts.get(p.id)?.author);
        if(authored.length>1||authored.some(p=>!forumAuthorEnabled(this.db,String(p.author).slice(5))))
          return fail(403,'app_tool_permission_denied');
      }
      if(plan.posts.some(item=>!dropped.has(item.id)&&((item.payload.parent&&!item.parent&&!dropped.has(String(item.payload.parent))
          &&oldPosts.get(item.id)?.parent!==item.payload.parent)||
        (item.payload.repostOf&&!item.repost&&!dropped.has(String(item.payload.repostOf))&&oldPosts.get(item.id)?.repostOf!==item.payload.repostOf))))
        return fail(400,'business_forum_parent_missing');
      if(plan.posts.some(item=>!oldPosts.has(item.id)&&item.parent&&dropped.has(item.parent)))
        return fail(400,'business_forum_parent_missing');
      plan.posts=plan.posts.filter(item=>!dropped.has(item.id));
      for(const item of plan.posts)if(item.repost&&dropped.has(item.repost))item.repost=null;
      plan.edges=plan.edges.filter(edge=>edge.owner!=='self'||!['likes','reposts'].includes(edge.kind)||!dropped.has(edge.target));
      const originals=new Map((this.db.prepare('SELECT * FROM forum_posts').all() as ForumRow[]).map(row=>[row.id,row]));
      for(const item of plan.posts){
        const original=originals.get(item.id);
        if(!original)continue;
        item.legacyId=original.legacy_id;
        const originalPayload=payload(original);
        if(!original.parent_id&&originalPayload.parent&&!item.parent)item.payload.parent=originalPayload.parent;
        if(!original.repost_id&&originalPayload.repostOf&&!item.repost)item.payload.repostOf=originalPayload.repostOf;
      }
      const ambiguous=this.db.prepare('SELECT * FROM forum_edges WHERE ambiguous=1 ORDER BY ordinal').all() as ForumEdgeRow[];
      for(const item of ambiguous){
        if(item.owner_ref!=='self'&&!plan.actors.some(actor=>actor.id===item.owner_ref))continue;
        const siblings=plan.edges.filter(edge=>edge.owner===item.owner_ref&&edge.kind===item.kind);
        if(siblings.some(edge=>edge.target===item.target_ref))return fail(409,'business_forum_edge_ambiguous');
        const ordinal=Math.max(-1,...siblings.map(edge=>edge.ordinal))+1;
        plan.edges.push({owner:item.owner_ref,kind:item.kind,target:item.target_ref,ordinal,
          value:JSON.parse(item.payload),post:null,ambiguous:true});
      }
      this.writeForum(plan);
      if(prior)this.db.prepare("UPDATE app_records SET payload=?,revision=revision+1 WHERE domain='forum-meta' AND id='forum'")
        .run(JSON.stringify(plan.meta));
      else this.insertRecord({domain:'forum-meta',id:'forum',role:null,key:'forum',payload:plan.meta},0);
      if(share&&(!this.role(share.role)||!plan.posts.some(post=>post.id===share.message.forumPostId)))
        return fail(400,'business_forum_share_invalid');
      const message=share?this.conversations.appendLinkedMessage(share.role,share.id,share.message):null;
      return {revision:expectedRevision+1,message};
    });
  }

  private validateForumTool(previous:Profile|null,next:Profile,tool:{role:string;turnId:string;args:Profile},share:ForumWrite['share']){
    const actor='char:'+tool.role;
    const args=tool.args,action=String(args.action);
    const before=previous??{posts:[],charActors:{},people:{},following:[],likes:{},reposts:{}};
    const split=(value:Profile)=>{
      const {posts,people,charActors,...root}=value;
      const accounts=record(charActors)?{...charActors}:{};
      delete accounts[actor];
      return {posts:Array.isArray(posts)?posts.filter(record):[],people:record(people)?people:{},accounts,root};
    };
    const same=(a:unknown,b:unknown)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
    const account=(value:Profile)=>{
      const entry=record(value.charActors)?value.charActors[actor]:undefined;
      const result:Profile={following:{},likes:{},reposts:{},votes:{},profile:{},...record(entry)&&entry};
      delete result.operations;
      const field:Record<string,string>={follow:'following',like:'likes',repost:'reposts',vote:'votes',
        profile:'profile',configure_feed:'preferences'};
      const changed=field[action];
      if(changed)delete result[changed];
      return result;
    };
    if(!same(account(before),account(next)))return fail(403,'app_tool_permission_denied');
    const a=split(before),b=split(next);
    if(!same(a.root,b.root)||!same(a.accounts,b.accounts)||
        Object.entries(a.people).some(([key,value])=>!same(value,b.people[key]))||
        (action!=='refresh'&&!same(a.people,b.people))||
        (action==='share')!==Boolean(share))return fail(403,'app_tool_permission_denied');
    const beforePosts=new Map(a.posts.map(post=>[post.id,post]));
    const afterPosts=new Map(b.posts.map(post=>[post.id,post]));
    const removed=a.posts.filter(post=>!afterPosts.has(post.id));
    const added=b.posts.filter(post=>!beforePosts.has(post.id));
    // Existing forum actions prepend new posts and leave the remaining posts in place.
    const expectedOrder=[...added,...a.posts.filter(post=>afterPosts.has(post.id))].map(post=>post.id);
    if(afterPosts.size!==b.posts.length||!same(expectedOrder,b.posts.map(post=>post.id))||
        a.posts.some(post=>afterPosts.has(post.id)&&!same(post,afterPosts.get(post.id)))||
        (removed.length>0&&(action!=='delete_own'||removed.length!==1||removed[0]?.author!==actor||removed[0]?.id!==args.postId||
          a.posts.some(post=>post.parent===removed[0]?.id))))
      return fail(403,'app_tool_permission_denied');
    if(added.length>0){
      if(action==='refresh'){
        if(added.some(post=>!validId(post.author)||!Object.hasOwn(b.people,post.author)||Object.hasOwn(a.people,post.author)))
          return fail(403,'app_tool_permission_denied');
      }else if(!['publish','reply'].includes(action)||added.length!==1||added[0]?.author!==actor||
          (action==='reply'?added[0]?.parent!==args.postId||!beforePosts.has(args.postId):Boolean(added[0]?.parent)))
        return fail(403,'app_tool_permission_denied');
    }
    const deny=()=>fail(403,'app_tool_permission_denied');
    const local=(value:Profile)=>{
      const item=record(value.charActors)?value.charActors[actor]:undefined;
      return record(item)?item:{};
    };
    const old=local(before),updated=local(next);
    const post=beforePosts.get(args.postId);
    const shorten=(value:unknown)=>Array.from(String(value??'').trim()).slice(0,55).join('').slice(0,55).replace(/[\uD800-\uDBFF]$/u,'');
    const oldOps=record(old.operations)?old.operations:{};
    const op=tool.turnId+'|'+JSON.stringify(Object.fromEntries(Object.entries(args).sort(([a],[b])=>a.localeCompare(b))));
    if(Object.hasOwn(oldOps,op))return deny();
    const operations={...oldOps,[op]:share?.id??(['publish','reply'].includes(action)?added[0]?.id??'':'')};
    if(action!=='refresh'&&Object.keys(operations).length>128)delete operations[Object.keys(operations)[0]];
    if(!same(operations,updated.operations))return deny();
    if(['publish','reply'].includes(action)){
      const item=added[0];
      if(!item||!validId(item.id)||item.text!==(args.text??'')||item.location!==args.location||
        !same(item.poll,args.poll?{options:args.poll}:undefined)||
        (item.image!==undefined&&(typeof item.image!=='string'||(args.stickerIndex===undefined&&!args.imageDescription)))||
        Object.keys(item).some(key=>!['id','author','text','at','location','image','parent','poll'].includes(key)))return deny();
    }
    if(action==='delete_own'&&removed.length!==1)return deny();
    if(action==='share'&&(!share||!post||share.role!==tool.role||share.message.author!=='char'||
      share.message.forumPostId!==args.postId||share.message.id!==share.id||share.message.role!==tool.role||
      share.message.photo!==post.image||!(Array.isArray(post.demo)?post.demo:[post.text]).some(value=>
        share.message.text===shorten(value))||Object.keys(share.message).some(key=>
        !['id','role','author','forumPostId','text','photo','createdAt'].includes(key))))return deny();
    const fields:Record<string,string>={like:'likes',repost:'reposts',follow:'following',vote:'votes'};
    const field=fields[action];
    if(field){
      const target=action==='follow'?args.authorId:args.postId;
      if(!validId(target)||(action==='follow'?(target===actor||!a.posts.some(item=>item.author===target)):!post))return deny();
      const existing=old[field];
      const expected:Profile={...record(existing)&&existing};
      const entries=updated[field];
      if(action==='vote'){
        if(Object.hasOwn(expected,target)||!record(post?.poll)||!Array.isArray(post.poll.options)||
          !post.poll.options[Number(args.option)])return deny();
        expected[target]=args.option;
      }else if(args.enabled){
        const time=record(entries)?entries[target]:undefined;
        if(action!=='follow'&&(!Number.isSafeInteger(time)||Number(time)<0))return deny();
        expected[target]=action==='follow'?true:time;
      }else delete expected[target];
      if(!same(expected,entries))return deny();
    }
    if(action==='profile'){
      const previousProfile=record(old.profile)?old.profile:{};
      const handle=typeof args.handle==='string'?args.handle.toLowerCase():previousProfile.handle;
      if(!same(updated.profile,{name:args.name,bio:args.bio,...(typeof handle==='string'&&handle&&{handle})}))return deny();
    }
    if(action==='configure_feed'&&!same(updated.preferences,{posts:args.posts,comments:args.comments,
      countries:[...new Set(Array.isArray(args.countries)?args.countries:[])]}))return deny();
    if(!['publish','reply','delete_own','share','refresh','profile','configure_feed',...Object.keys(fields)].includes(action))return deny();
  }

  saveRecord(operationId:string,command:RecordWrite){
    return this.mutate(operationId,'interaction',command,()=>{
      const {domain,role,id,expectedRevision,value,remove}=command;
      if((domain==='couple'||domain==='keepsake')? !role||!this.role(role):role!==null)
        return fail(400,'business_social_role_invalid');
      if((domain==='couple'&&id!==role)||(domain==='social-settings'&&id!=='selection'))
        return fail(400,'business_social_key_invalid');
      const key=domain==='keepsake'?JSON.stringify([role,id]):id;
      const row=this.appRecord(domain,key);
      if((row?.revision??0)!==expectedRevision)return fail(409,'business_revision_conflict');
      if(remove){
        if(!row||row.deleted)return fail(404,'business_social_record_missing');
        this.db.prepare('UPDATE app_records SET deleted=1,revision=revision+1 WHERE domain=? AND id=?').run(domain,key);
        return {id,role,deleted:true,revision:expectedRevision+1};
      }
      const previous=row&&!row.deleted?payload(row):{};
      // Old imports may echo a date. It is read-only, independent of the current anniversary.
      if(!value||(domain==='couple'&&(Object.hasOwn(value,'keepsakes')||
          Object.hasOwn(value,'date')&&(typeof value.date!=='string'||value.date!==previous.date)))||
        (domain==='reel-save'&&typeof value.saved!=='boolean'))return fail(400,'business_social_record_invalid');
      const next={...previous,...value};
      if(domain==='couple'&&Object.hasOwn(value,'garden')&&!next.acceptedAt)return fail(409,'business_garden_unavailable');
      if(domain==='couple'&&role&&Object.hasOwn(value,'garden')){
        const before=gardenNotes(previous.garden);
        const added=gardenNotes(next.garden).filter(n=>!before.some(old=>old.at===n.at&&old.text===n.text));
        for(const note of added)this.life.recordNote(role,'garden',note.text,note.at);
      }
      if(domain==='keepsake'&&!['user','char','both'].includes(String(next.by)))return fail(400,'business_keepsake_invalid');
      if(domain==='keepsake'&&!row&&role&&!this.sourceMessage(role,id,false,next.photoSourceId))return fail(404,'business_keepsake_source_missing');
      if(domain==='social-settings'&&['togetherRoleId','coupleDesktopRoleId'].some(field=>
        Object.hasOwn(value,field)&&value[field]!==''&&!this.role(value[field])))return fail(400,'business_social_role_invalid');
      if(row)this.db.prepare('UPDATE app_records SET payload=?,revision=revision+1,deleted=0 WHERE domain=? AND id=?')
        .run(JSON.stringify(next),domain,key);
      else{
        const ordinal=Number(this.db.prepare('SELECT COALESCE(MAX(ordinal),-1)+1 AS next FROM app_records WHERE domain=?')
          .get(domain)?.next);
        this.insertRecord({domain,id:key,role,key:id,payload:next},ordinal);
      }
      return {id,role,revision:expectedRevision+1,payload:next};
    });
  }
}
