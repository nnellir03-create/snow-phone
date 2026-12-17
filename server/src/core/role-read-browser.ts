// Isolated browser entry point. The trial host supplies the current binding, never model-supplied identity.
type Diary={day:string;text:string;deleted?:boolean};
type Moment={author?:string;visibility?:string;audience?:string[];deleted?:boolean;text:string};
declare function canViewMoment(post:Moment,role:string):boolean;
type Archive={posts?:Moment[];settings:{behavior4:boolean};roles:{id:string;chatDaily?:{diaries?:Diary[]}}[]};
declare const SnowPhoneLegacyStore:{createStore():{readVersion():{raw:string};requireVersion(version:{raw:string}):void};parseState(raw:string):Archive};

export function readBoundArchive({role,name,args}:{role:string;name:string;args:Record<string,unknown>}){
  const store=SnowPhoneLegacyStore.createStore(),version=store.readVersion();
  const snapshot=SnowPhoneLegacyStore.parseState(version.raw);
  const roles=snapshot.roles.filter(item=>item.id===role);
  if(snapshot.settings?.behavior4!==true||roles.length!==1||!/^synthetic-f3-reader-[ab]$/.test(role))
    throw Error('tool_permission_denied');
  if(name==='read_character_diary'&&Object.keys(args).length===1&&typeof args.day==='string'&&/^\d{4}-\d\d-\d\d$/.test(args.day)){
    const date=new Date(args.day);
    if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==args.day)throw Error('invalid_tool_arguments');
    const rows=(roles[0].chatDaily?.diaries??[]).filter(item=>item.day===args.day&&!item.deleted);
    if(rows.length>1||rows.length&&typeof rows[0].text!=='string')throw Error('tool_state_conflict');
    store.requireVersion(version);
    return {day:args.day,excerpt:rows.length?Array.from(rows[0].text).slice(0,160).join(''):null};
  }
  if(name==='read_visible_moments'&&!Object.keys(args).length){
    const excerpts:string[]=[];
    const posts=snapshot.posts??[];
    for(let i=posts.length-1;i>=0&&excerpts.length<3;i--){
      const post=posts[i];
      if(!post||post.deleted||typeof post.text!=='string'||!post.text.trim())continue;
      if(post.author!==undefined&&!snapshot.roles.some(item=>item.id===post.author))continue;
      if(post.visibility!==undefined&&!['','public','private','partial'].includes(post.visibility))continue;
      if(post.visibility==='partial'&&post.author!==role&&!Array.isArray(post.audience))continue;
      if(canViewMoment(post,role))excerpts.unshift(Array.from(post.text).slice(0,80).join(''));
    }
    store.requireVersion(version);
    return {excerpts};
  }
  throw Error('invalid_tool_arguments');
}
