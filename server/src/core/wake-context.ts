import type {DatabaseSync} from 'node:sqlite';
type Scope={send:boolean;read?:'calendar.read'|'memory.read'};
export function wakeScope(agent:Record<string,Scope>|undefined,role:string,owner=false):Scope|undefined{
  if(!agent)return;
  if(!Object.hasOwn(agent,role))return owner?undefined:{send:false};
  const scope=agent[role];
  // Earlier owner policies also listed idle roles without a selected read.
  return owner&&scope.send&&!scope.read?undefined:scope;
}

const plain=(v:unknown)=>typeof v==='string'?v:undefined;
const normalize=(s:string)=>s.normalize('NFKC').toLowerCase();
function tokens(s:string){
  const wide=(s.match(/[\u2e80-\u9fff\uac00-\ud7af]/gu)||[]).length;
  return wide+Math.ceil((Array.from(s).length-wide)/4);
}
// Project the same saved character card before each scene applies its own audience and byte budget.
export function characterCard(p:Record<string,unknown>){
  return {name:p.name||p.nickname||'Char',nickname:p.nickname,gender:p.gender,personality:p.personality,
    identity:p.identity,behavior:p.behavior,chatPrompt:p.chatPrompt,background:p.bs,relation:p.relation,prompt:p.prompt,
    foodLikes:p.foodLikes,foodDislikes:p.foodDislikes,foodReview:p.foodReview};
}
export function roleProfileFields(profile:Record<string,unknown>,budget:number):Record<string,string>{
  // Preserve short fields. Only the request gets explicitly labelled excerpts of over-budget fields.
  const fields=Object.fromEntries(Object.entries(profile).filter((entry):entry is [string,string]=>typeof entry[1]==='string'));
  const size=(value:unknown)=>Buffer.byteLength(JSON.stringify(value));
  if(size(fields)<=Math.min(budget,16000))return fields;
  const bytes=Object.entries(fields).map(([key,value])=>({key,value,cost:size(value)}));
  for(const {key,value} of bytes.sort((a,b)=>b.cost-a.cost)){
    if(value.length<=16000&&size(fields)<=budget)continue;
    if(value.length<=960)continue;
    delete fields[key];
    const first=Array.from(value.slice(0,800)).slice(0,320).join('');
    const last=Array.from(value.slice(-800)).slice(-320).join('');
    fields[key+'StartExcerpt']=first;
    fields[key+'EndExcerpt']=last;
  }
  return fields;
}
export function wakeContext(db:DatabaseSync,role:string,p:Record<string,unknown>,language:unknown,history:readonly {text:string}[]){
  const user=JSON.parse(String(db.prepare("SELECT payload FROM profiles WHERE kind='user'").get()?.payload??'{}'));
  const character={...roleProfileFields(characterCard(p),12000),
    userName:plain(user.name),
    userNickname:plain(user.nickname),userPersona:plain(user.persona)};
  const blocks:string[]=[];
  for(const row of db.prepare('SELECT payload FROM worldbooks WHERE deleted=0 ORDER BY ordinal,id').all()){
    const b=JSON.parse(String(row.payload));
    if(b?.enabled!==true||!Array.isArray(b.scenes)||!b.scenes.includes('chat')||!Array.isArray(b.roles)||
      (b.roles.length&&!b.roles.includes(role))||!Array.isArray(b.entries)||!Number.isInteger(b.depth)||b.depth<1||!Number.isFinite(b.budget))continue;
    const recent=history.slice(-b.depth).map(m=>normalize(m.text));
    const title='【'+b.name+'】';
    let block=title,used=tokens(title);
    for(const mode of ['always','keyword'])for(const entry of b.entries){
      if(entry?.enabled!==true||entry.mode!==mode||!plain(entry.content)?.trim())continue;
      if(mode==='keyword'&&(!Array.isArray(entry.keywords)||!entry.keywords.some((k:unknown)=>
        typeof k==='string'&&k.trim()&&recent.some(text=>text.includes(normalize(k))))))continue;
      const text='\n'+entry.name+'\n'+entry.content;
      if(used+tokens(text)>b.budget||[...blocks,block+text].join('\n\n').length>2200)continue;
      used+=tokens(text);
      block+=text;
    }
    if(block!==title)blocks.push(block);
  }
  const saved=p.chatInsights;
  const fields:Record<string,string>={};
  if(saved&&typeof saved==='object'&&!Array.isArray(saved)){
    for(const key of ['thought','perspective','wish']){
      const value=plain((saved as Record<string,unknown>)[key]);
      if(value?.trim()&&value.length<=240)fields[key]=value;
    }
  }
  return {character,insights:Object.keys(fields).length?fields:undefined,responseLanguage:languages.get(String(language)),worldbook:blocks.join('\n\n')||undefined};
}
export const languages=new Map([['简体中文','zh-Hans'],['繁體中文','zh-Hant'],['English','en'],['日本語','ja'],['한국어','ko']]);

export function withWakeRead(content:string,authorizedContext:unknown){
  const data={...JSON.parse(content),authorizedContext};
  let result=JSON.stringify(data);
  for(const field of ['insights','characterActivity']){
    if(Buffer.byteLength(result)<=16384)break;
    delete data[field];
    result=JSON.stringify(data);
  }
  return Buffer.byteLength(result)<=16384?result:undefined;
}
