// Isolated browser entry point. The trial host supplies the current binding, never model-supplied identity.
type Diary={day:string;text:string;deleted?:boolean};
type Archive={settings:{behavior4:boolean};roles:{id:string;chatDaily?:{diaries?:Diary[]}}[]};
declare const SnowPhoneLegacyStore:{createStore():{readVersion():{raw:string};requireVersion(version:{raw:string}):void};parseState(raw:string):Archive};

export function readBoundArchive({role,name,args}:{role:string;name:string;args:Record<string,unknown>}){
  const store=SnowPhoneLegacyStore.createStore(),version=store.readVersion();
  const snapshot=SnowPhoneLegacyStore.parseState(version.raw);
  const roles=snapshot.roles.filter(item=>item.id===role);
  if(snapshot.settings?.behavior4!==true||roles.length!==1||!/^synthetic-f3-reader-[ab]$/.test(role))
    throw Error('tool_permission_denied');
  if(name==='read_character_diary'&&Object.keys(args).length===1&&typeof args.day==='string'&&/^\d{4}-\d\d-\d\d$/.test(args.day)){
    const rows=(roles[0].chatDaily?.diaries??[]).filter(item=>item.day===args.day&&!item.deleted);
    if(rows.length>1||rows.length&&typeof rows[0].text!=='string')throw Error('tool_state_conflict');
    store.requireVersion(version);
    return {day:args.day,excerpt:rows.length?Array.from(rows[0].text).slice(0,160).join(''):null};
  }
  throw Error('invalid_tool_arguments');
}
