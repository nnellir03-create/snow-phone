// Isolated browser entry point. The trial host supplies the current binding, never model-supplied identity.
type Diary={day:string;text:string;deleted?:boolean};
type Moment={author?:string;visibility?:string;audience?:string[];deleted?:boolean;text:string};
declare function canViewMoment(post:Moment,role:string):boolean;
type Archive={couples?:Record<string,{acceptedAt:number;anniversary?:string}>;posts?:Moment[];settings:{behavior4:boolean};roles:{id:string;chatDaily?:{diaries?:Diary[]}}[]};
declare const SnowPhoneLegacyStore:{createStore():{readVersion():{raw:string};requireVersion(version:{raw:string}):void};parseState(raw:string):Archive};

type Progress={charId:string;anchor:number;openedAt:number};
declare function sharedBookForRole(role:string):(Progress&{id:string;chapters?:{offset:number;title:string}[]})|undefined;
declare const deletingBooks:Set<string>;
declare function useBookStore(mode:'readonly',action:(db:IDBObjectStore)=>IDBRequest):Promise<{readingState?:Progress}|undefined>;

export async function readBoundArchive({role,name,args,pin}:{role:string;name:string;args:Record<string,unknown>;pin?:{bookId:string;openedAt:number;anchor:number}}){
  const store=SnowPhoneLegacyStore.createStore(),version=store.readVersion();
  const snapshot=SnowPhoneLegacyStore.parseState(version.raw);
  const roles=snapshot.roles.filter(item=>item.id===role);
  if(snapshot.settings?.behavior4!==true||roles.length!==1||!/^synthetic-f3-reader-[ab]$/.test(role))
    throw Error('tool_permission_denied');
  if(name==='read_relationship_date'&&!Object.keys(args).length){
    const space=snapshot.couples?.[role];
    if(!space||!Number.isSafeInteger(space.acceptedAt)||space.acceptedAt<=0)throw Error('tool_permission_denied');
    const date=space.anniversary||null;
    if(date!==null&&(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||
      new Date(date).toISOString().slice(0,10)!==date))throw Error('tool_state_conflict');
    store.requireVersion(version);
    return {date};
  }
  if(name==='read_shared_reading_position'&&!Object.keys(args).length){
    const book=sharedBookForRole(role);
    if(!book||book.id!==pin?.bookId||book.charId!==role||deletingBooks.has(book.id))throw Error('tool_permission_denied');
    const id=book.id;
    let exists=false;
    const row=await useBookStore('readonly',db=>{
      const key=db.getKey(id);
      key.onsuccess=()=>{exists=key.result===id;};
      return db.get('progress:'+id);
    });
    store.requireVersion(version);
    const progress=row?.readingState;
    if(!exists||deletingBooks.has(id)||sharedBookForRole(role)!==book||book.id!==id||book.charId!==role||
      !progress||progress.charId!==role||progress.openedAt!==pin.openedAt||book.openedAt!==progress.openedAt||
      !Number.isSafeInteger(progress.anchor)||progress.anchor<0||book.anchor!==progress.anchor||progress.anchor!==pin.anchor)
      throw Error('tool_state_conflict');
    const chapter=book.chapters?.findLast(item=>item.offset<=progress.anchor)?.title;
    return {anchor:progress.anchor,chapter:chapter===undefined?null:Array.from(chapter).slice(0,64).join('')};
  }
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
