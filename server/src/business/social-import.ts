import {record,sequence,validId,field,type SourceRow} from './conversation-import.ts';
import type {ImportRow,Profile} from './profile-repository.ts';

export type SocialIssue={path:string;code:string;value:unknown};
export type RoleResolver=(id:unknown)=>string|undefined;
export type Comment=SourceRow&{parent:string|null;role:string|null};
export type Moment=SourceRow&{role:string|null;comments:Comment[]};
export type Actor={id:string;kind:'self'|'char'|'people';role:string|null;payload:Profile};
const edgeKinds=['following','likes','reposts','votes'] as const;
type EdgeKind=typeof edgeKinds[number];
type Edge={owner:string;kind:EdgeKind;target:string;ordinal:number;value:unknown;post?:string|null;ambiguous?:boolean};
type Post=SourceRow&{parent:string|null;repost:string|null;author:string|null};
export type ForumPlan={meta:Profile;actors:Actor[];posts:Post[];edges:Edge[]};
export type SocialRecord={domain:'couple'|'keepsake'|'social-settings'|'reel-save';id:string;role:string|null;key:string;payload:Profile};
export type SocialPlan={moments:Moment[];forum?:ForumPlan;records:SocialRecord[];issues:SocialIssue[];summary:object};

function array(value:unknown,path:string,issues:SocialIssue[]){
  if(value===undefined)return [];
  if(Array.isArray(value))return value as unknown[];
  issues.push({path,code:'invalid_collection',value});
  return [];
}

function mapping<T extends SourceRow>(rows:T[],legacyKey:(row:T)=>unknown){
  const keys=new Map<string,string|null>();
  for(const row of rows){
    const key=legacyKey(row);
    if(validId(key))keys.set(key,keys.has(key)?null:row.id);
  }
  return (id:unknown)=>validId(id)?keys.get(id)??null:null;
}

export function planMoment(value:Profile,ordinal:number,id:string,legacyId:string|null,resolve:RoleResolver,issues:SocialIssue[]):Moment|null{
  const path='posts.'+ordinal;
  const role=value.author==null||value.author===''?null:resolve(value.author);
  if(role===undefined){
    issues.push({path,code:'unresolved_moment_author',value});
    return null;
  }
  const {comments:raw,...payload}=value;
  const comments=array(raw,path+'.comments',issues);
  const next=sequence(comments,'moment',id);
  const rows=comments.flatMap((item,index)=>{
    const original=typeof item==='string'?{id:'legacy-'+index,text:item}:item;
    if(!record(original)){
      issues.push({path:path+'.comments.'+index,code:'invalid_comment',value:item});
      return [];
    }
    let role:string|null=null;
    if(original.author!=null&&original.author!==''){
      role=resolve(original.author)??null;
      if(role===null){
        issues.push({path:path+'.comments.'+index,code:'unresolved_comment_author',value:item});
        return [];
      }
    }
    const row=next(original,index);
    return [{...row,role,parent:null as string|null}];
  });
  const byLegacy=mapping(rows,row=>row.payload.id);
  for(const row of rows){
    row.parent=byLegacy(row.payload.replyTo);
    if(row.parent===row.id)row.parent=null;
    if(row.payload.replyTo&&!row.parent)
      issues.push({path:path+'.comments.'+row.ordinal+'.replyTo',code:'unresolved_comment_parent',value:row.payload.replyTo});
  }
  return {id,ordinal,legacyId,role,payload,comments:rows};
}

export function planForum(data:Profile,digest:string,resolve:RoleResolver,issues:SocialIssue[]):ForumPlan{
  const {profile,people,charActors,posts:rawPosts,...meta}=data;
  const actors:Actor[]=[];
  const edges:Edge[]=[];
  const recordEdges=(owner:string,source:Profile)=>{
    for(const kind of edgeKinds){
      const values=source[kind];
      if(kind==='following'&&owner==='self'&&Array.isArray(values)){
        values.forEach((target,ordinal)=>{
          if(validId(target))edges.push({owner,kind,target,ordinal,value:true});
          else issues.push({path:'forum.following.'+ordinal,code:'invalid_forum_target',value:target});
        });
        delete source[kind];
      }else if(record(values)){
        Object.entries(values).forEach(([target,value],ordinal)=>{
          if(validId(target))edges.push({owner,kind,target,ordinal,value});
          else issues.push({path:'forum.'+owner+'.'+kind+'.'+ordinal,code:'invalid_forum_target',value});
        });
        delete source[kind];
      }
    }
  };
  if(record(profile))actors.push({id:'self',kind:'self',role:null,payload:profile});
  else if(profile!==undefined)meta.profile=profile;
  if(record(people))for(const [id,value] of Object.entries(people)){
    if(validId(id)&&id!=='self'&&!id.startsWith('char:')&&record(value))actors.push({id,kind:'people',role:null,payload:value});
    else issues.push({path:'forum.people.'+id,code:'invalid_forum_actor',value});
  }
  if(record(charActors))for(const [id,value] of Object.entries(charActors)){
    const role=id.startsWith('char:')?resolve(id.slice(5)):undefined;
    if(!role||!record(value)){issues.push({path:'forum.charActors.'+id,code:'unresolved_forum_actor',value});continue;}
    const account={...value};
    const actor='char:'+role;
    recordEdges(actor,account);
    actors.push({id:actor,kind:'char',role,payload:account});
  }
  recordEdges('self',meta);
  const values=array(rawPosts,'forum.posts',issues);
  const next=sequence(values,digest,'forum');
  const posts=values.flatMap((item,index)=>{
    if(!record(item)){issues.push({path:'forum.posts.'+index,code:'invalid_forum_post',value:item});return [];}
    if(typeof item.author==='string'&&item.author.startsWith('char:')&&!resolve(item.author.slice(5))){
      issues.push({path:'forum.posts.'+index,code:'unresolved_forum_author',value:item});
      return [];
    }
    return [{...next(item,index),author:field(item.author),parent:null as string|null,repost:null as string|null}];
  });
  const byLegacy=mapping(posts,row=>row.payload.id);
  for(const post of posts){
    post.parent=byLegacy(post.payload.parent);
    post.repost=byLegacy(post.payload.repostOf);
    if(post.parent===post.id)post.parent=null;
    if(post.repost===post.id)post.repost=null;
    if(post.payload.parent&&!post.parent)issues.push({path:'forum.posts.'+post.ordinal+'.parent',
      code:'unresolved_forum_parent',value:post.payload.parent});
    if(post.payload.repostOf&&!post.repost)issues.push({path:'forum.posts.'+post.ordinal+'.repostOf',
      code:'unresolved_forum_repost',value:post.payload.repostOf});
  }
  // Preserve ordered follow lists and compatibility edges even when a legacy target is absent.
  const multiplicity=new Map<string,number>();
  for(const post of posts)if(validId(post.payload.id))
    multiplicity.set(post.payload.id,(multiplicity.get(post.payload.id)??0)+1);
  for(const edge of edges){
    if(edge.kind==='following')continue;
    edge.post=byLegacy(edge.target);
    edge.ambiguous=(multiplicity.get(edge.target)??0)>1;
    if(edge.ambiguous)issues.push({path:'forum.'+edge.owner+'.'+edge.kind+'.'+edge.ordinal,
      code:'ambiguous_forum_edge',value:edge.target});
  }
  return {meta,actors,posts,edges};
}

export function planSocialImport(data:Profile,digest:string,profiles:ImportRow[]):SocialPlan{
  const roles=new Map<string,string|null>();
  for(const {row,legacyId} of profiles){
    if(row.kind!=='char'||legacyId===null)continue;
    const key:unknown=JSON.parse(legacyId);
    if(validId(key))roles.set(key,roles.has(key)?null:row.id);
  }
  const resolve:RoleResolver=key=>validId(key)?roles.get(key)??undefined:undefined;
  const issues:SocialIssue[]=[];
  const values=array(data.posts,'posts',issues);
  const next=sequence(values,digest,'moment');
  const moments=values.flatMap((value,ordinal)=>{
    if(!record(value)){issues.push({path:'posts.'+ordinal,code:'invalid_moment',value});return [];}
    const id=next(value,ordinal);
    const row=planMoment(value,ordinal,id.id,id.legacyId,resolve,issues);
    return row?[row]:[];
  });
  const forum=record(data.forum)?planForum(data.forum,digest,resolve,issues):undefined;
  if(data.forum!==undefined&&!forum)issues.push({path:'forum',code:'invalid_forum',value:data.forum});
  const records:SocialRecord[]=[];
  if(record(data.couples))for(const [key,value] of Object.entries(data.couples)){
    const role=resolve(key);
    if(!role||!record(value)){issues.push({path:'couples.'+key,code:'unresolved_couple_role',value});continue;}
    const {keepsakes,...payload}=value;
    records.push({domain:'couple',id:role,role,key,payload});
    if(record(keepsakes))for(const [id,snapshot] of Object.entries(keepsakes)){
      if(!validId(id)||!record(snapshot)){issues.push({path:'couples.'+key+'.keepsakes.'+id,code:'invalid_keepsake',value:snapshot});continue;}
      records.push({domain:'keepsake',id:JSON.stringify([role,id]),role,key:id,payload:snapshot});
    }else if(keepsakes!==undefined)issues.push({path:'couples.'+key+'.keepsakes',code:'invalid_collection',value:keepsakes});
  }
  const settings=Object.fromEntries(['togetherRoleId','coupleDesktopRoleId'].filter(key=>Object.hasOwn(data,key)).map(key=>[key,data[key]]));
  if(Object.keys(settings).length)records.push({domain:'social-settings',id:'selection',role:null,key:'selection',payload:settings});
  if(record(data.reelSaves))for(const [key,value] of Object.entries(data.reelSaves)){
    if(validId(key)&&typeof value==='boolean')records.push({domain:'reel-save',id:key,role:null,key,payload:{saved:value}});
    else issues.push({path:'reelSaves.'+key,code:'invalid_reel_save',value});
  }
  return {moments,forum,records,issues,summary:{sourceMoments:values.length,moments:moments.length,
    comments:moments.reduce((n,item)=>n+item.comments.length,0),actors:forum?.actors.length??0,
    posts:forum?.posts.length??0,edges:forum?.edges.length??0,
    couples:records.filter(item=>item.domain==='couple').length,keepsakes:records.filter(item=>item.domain==='keepsake').length,
    reelSaves:records.filter(item=>item.domain==='reel-save').length,issues:issues.length}};
}
