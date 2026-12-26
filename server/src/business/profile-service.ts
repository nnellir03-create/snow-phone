import {createRequire} from 'node:module';
import {planConversationImport,sequence,record as isProfile,validId as validLegacyId} from './conversation-import.ts';
import {planLifeImport} from './life-import.ts';
import {planSocialImport} from './social-import.ts';
import {canonicalDigest} from './operation.ts';
import {prepareLibrary} from './library-import.ts';
import {fail} from '../contracts.ts';
import {ProfileRepository,type ImportIssue,type ImportRow,type Profile,type ProfileKind,type ProfileRow} from './profile-repository.ts';

const require=createRequire(import.meta.url);
const {verify}=require('../../../storage/snapshot.js') as {
  verify(value:unknown):Promise<{raw:string|null;damaged:boolean;records:unknown[]}>;
};
const publicRow=({kind,id,revision,payload}:ProfileRow)=>({kind,id,revision,profile:JSON.parse(payload) as Profile});

export type ImportScope='profiles'|'conversation'|'character-life'|'social'|'library'|'apps';

export class ProfileService {
  constructor(private readonly repo:ProfileRepository){}
  read(){
    const {source,rows}=this.repo.snapshot();
    const current=rows.map(publicRow);
    return {source,user:current.find(row=>row.kind==='user')??null,roles:current.filter(row=>row.kind==='char')};
  }
  async import(backup:unknown,authorize:()=>unknown,scope:ImportScope='profiles'){
    const includeLibrary=scope==='library'||scope==='apps';
    const libraryFiles=includeLibrary?this.repo.library?.files:undefined;
    const includeSocial=scope==='social'||includeLibrary;
    const includeLife=scope==='character-life'||includeSocial;
    let verified;
    try{verified=await verify(backup);}
    catch{return fail(400,'invalid_business_backup');}
    if(verified.damaged||(!libraryFiles&&verified.raw===null))return fail(400,'invalid_business_backup');
    const data=JSON.parse(verified.raw??'{}');
    const digest=(backup as {sha256:string}).sha256;
    const roles:unknown[]=data.roles??[];
    const roleIds=new Set<string>();
    const nextRole=sequence(roles,digest,null,roleIds);
    const originalRoles=new Map<string,string|null>();
    const rows:ImportRow[]=[],issues:ImportIssue[]=[];
    let remapped=0;
    if(Object.hasOwn(data,'user')){
      if(isProfile(data.user))rows.push({legacyId:null,row:{kind:'user',id:'user',ordinal:0,revision:1,payload:JSON.stringify(data.user)}});
      else issues.push({kind:'user',ordinal:0,code:'invalid_profile',payload:data.user});
    }
    roles.forEach((item,ordinal)=>{
      if(!isProfile(item)){issues.push({kind:'char',ordinal,code:'invalid_profile',payload:item});return;}
      const {id,legacyId}=nextRole(item,ordinal);
      if(item.id!==id)remapped++;
      // An ambiguous source ID must never be assigned to either character.
      if(validLegacyId(item.id))originalRoles.set(item.id,originalRoles.has(item.id)?null:id);
      rows.push({legacyId,row:{kind:'char',id,ordinal,revision:1,payload:JSON.stringify({...item,id})}});
    });
    const conversation=scope!=='profiles'?planConversationImport(data,digest,originalRoles):undefined;
    const life=includeLife?planLifeImport(data,digest,rows,originalRoles):undefined;
    const social=includeSocial?planSocialImport(data,digest,originalRoles):undefined;
    authorize();
    const library=libraryFiles?await prepareLibrary(libraryFiles,data,verified.records,roleIds):undefined;
    if(library)authorize();
    const summary={digest,users:rows.length-roleIds.size,roles:roleIds.size,remapped,quarantined:issues.length};
    const apps=scope==='apps'?{data,roles:originalRoles}:undefined;
    return this.repo.import(digest,rows,issues,summary,conversation,life,social,library,apps);
  }
  save(kind:ProfileKind,id:string,revision:number,patch:Profile,operationId:string){
    if(kind==='char'&&Object.hasOwn(patch,'id')&&patch.id!==id)return fail(400,'business_role_id_mismatch');
    const digest=canonicalDigest({kind,id,revision,patch});
    const {row,replayed}=this.repo.save(kind,id,revision,patch,operationId,digest);
    return {...publicRow(row),replayed};
  }
}
