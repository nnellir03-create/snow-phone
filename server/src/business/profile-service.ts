import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {planConversationImport,record as isProfile,validId as validLegacyId} from './conversation-import.ts';
import {planLifeImport} from './life-import.ts';
import {planSocialImport} from './social-import.ts';
import {planApps} from './apps-import.ts';
import {prepareLibrary} from './library-import.ts';
import {fail} from '../contracts.ts';
import {ProfileRepository,type ImportIssue,type ImportRow,type Profile,type ProfileKind,type ProfileRow} from './profile-repository.ts';

const require=createRequire(import.meta.url);
const {verify}=require('../../../storage/snapshot.js') as {
  verify(value:unknown):Promise<{raw:string|null;damaged:boolean;records:unknown[]}>;
};
const hash=(data:string)=>createHash('sha256').update(data).digest('hex');
export {validLegacyId};
const publicRow=({kind,id,revision,payload}:ProfileRow)=>({kind,id,revision,profile:JSON.parse(payload) as Profile});

function canonical(value:unknown):unknown{
  if(Array.isArray(value))return value.map(canonical);
  if(isProfile(value))return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));
  return value;
}

export class ProfileService {
  constructor(private readonly repo:ProfileRepository){}
  read(){
    const {source,rows}=this.repo.snapshot();
    const current=rows.map(publicRow);
    return {source,user:current.find(row=>row.kind==='user')??null,roles:current.filter(row=>row.kind==='char')};
  }
  async import(backup:unknown,authorize:()=>unknown,includeConversation=false,includeLife=false,includeSocial=false,includeLibrary=false,includeApps=false){
    let verified;
    try{verified=await verify(backup);}
    catch{return fail(400,'invalid_business_backup');}
    if(verified.damaged||(!includeLibrary&&verified.raw===null))return fail(400,'invalid_business_backup');
    const data=JSON.parse(verified.raw??'{}');
    const digest=(backup as {sha256:string}).sha256;
    const roles:unknown[]=data.roles??[];
    const occupied=new Set(roles.flatMap(item=>isProfile(item)&&validLegacyId(item.id)?[item.id]:[]));
    const seen=new Set<string>();
    const rows:ImportRow[]=[],issues:ImportIssue[]=[];
    let remapped=0;
    if(Object.hasOwn(data,'user')){
      if(isProfile(data.user))rows.push({legacyId:null,row:{kind:'user',id:'user',ordinal:0,revision:1,payload:JSON.stringify(data.user)}});
      else issues.push({kind:'user',ordinal:0,code:'invalid_profile',payload:data.user});
    }
    roles.forEach((item,ordinal)=>{
      if(!isProfile(item)){issues.push({kind:'char',ordinal,code:'invalid_profile',payload:item});return;}
      const legacyId=Object.hasOwn(item,'id')?JSON.stringify(item.id):null;
      let id=validLegacyId(item.id)?item.id:null;
      if(!validLegacyId(id)||seen.has(id)){
        let suffix=0;
        do{id='legacy-'+hash(JSON.stringify([digest,ordinal,suffix++])).slice(0,32);}
        while(occupied.has(id)||seen.has(id));
        remapped++;
      }
      seen.add(id);
      rows.push({legacyId,row:{kind:'char',id,ordinal,revision:1,payload:JSON.stringify({...item,id})}});
    });
    const conversation=includeConversation?planConversationImport(data,digest,rows):undefined;
    const life=includeLife?planLifeImport(data,digest,rows):undefined;
    const social=includeSocial?planSocialImport(data,digest,rows):undefined;
    authorize();
    const library=includeLibrary&&this.repo.library?await prepareLibrary(this.repo.library.files,data,verified.records,rows):undefined;
    if(library)authorize();
    return this.repo.import(digest,rows,issues,{digest,users:rows.filter(item=>item.row.kind==='user').length,
      roles:rows.filter(item=>item.row.kind==='char').length,remapped,quarantined:issues.length},conversation,life,social,library,includeApps?planApps(data,digest,rows):undefined);
  }
  save(kind:ProfileKind,id:string,revision:number,patch:Profile,operationId:string){
    if(kind==='char'&&Object.hasOwn(patch,'id')&&patch.id!==id)return fail(400,'business_role_id_mismatch');
    const digest=hash(JSON.stringify(canonical({kind,id,revision,patch})));
    const {row,replayed}=this.repo.save(kind,id,revision,patch,operationId,digest);
    return {...publicRow(row),replayed};
  }
}
