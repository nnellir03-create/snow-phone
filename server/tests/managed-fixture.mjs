import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {importCandidate,auditCandidate} from '../dist/business/migration-audit.js';
import {openAuthority,publishCandidate} from '../dist/business/authority.js';
import {backupLibrary} from '../dist/business/library-backup.js';
import {ManagedBudget} from '../dist/business/managed-budget.js';
import {evidence} from '../dist/core/isolated-host.js';
import snapshot from '../../storage/snapshot.js';

export const tasks=['schedule','diary','event','habit','idle','memory'];
export const roles=['a','b','c','d'];
export const tariff={kind:'official',version:1,confirmed:true,noFallback:true,currency:'USD',input:10,
  output:20,cached:1,reasoning:20,tier:0,minimum:1,perRequest:17};
export const model=(index=0,keyVersion=1,protocol='openai-compatible')=>({
  base:index?'https://second.example/':'https://wake.example/',key:'fixture-'+index+'-'+keyVersion,
  label:'Mock',model:index?'mock-alt':'mock',protocol,parameters:{temperature:0,tokens:512}
});
export async function seed(enabled=true,now=Date.now){
  const root=await mkdtemp(join(tmpdir(),'snow-isolated-')),live=join(root,'live'),base=join(root,'base');
  const initial={roles:roles.map(id=>({id,name:id})),user:{name:'fixture'},notes:[],messages:[],
    settings:{behavior0:true,behavior1:true,toggle0:true,interval:1},wallet:{nextSalaryMonth:25000,ledger:[{id:'opening',cents:1000}]}};
  const source=new ProfileRepository(join(root,'seed'),join(root,'media'));
  const data=await snapshot.capture({readRaw:()=>JSON.stringify(initial),books:async()=>[]},'synthetic');
  try{await importCandidate(source,data,()=>{});await backupLibrary(source,base)}finally{source.close()}
  await publishCandidate(live,base,await auditCandidate(base,data,root));
  const config=join(root,'Snow Phone','config');await mkdir(config,{recursive:true});
  const file=join(config,'language-model.sqlite3'),models=new ConfigRepository(file);
  models.approve(model().base,0);
  models.activate(models.save(model(),1),2);
  const authority=await openAuthority(live),repo=authority.repo;
  const gate=new ManagedBudget(repo,models,now);
  const p={enabled,source:authority.generation,tasks,roles:Object.fromEntries(roles.map(r=>[r,tasks])),
    zone:'UTC',model:'mock',base:model().base,protocol:'openai-compatible',config:models.snapshot().revision,
    expires:now()+3*86400000,tariff,calls:256,money:100000};
  gate.update(0,p);
  const proof=join(root,'independent.json');
  const save=()=>writeFile(proof,JSON.stringify({evidence:evidence(gate),desktop:'a',drained:true}));
  await save();
  return {root,live,authority,repo,models,file,gate,p,proof,save};
}
export function append(repo,role,stamp=Date.now()){
  repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id:randomUUID(),
    profile:{role,author:'user',text:'Synthetic activity',createdAt:stamp,turnId:randomUUID()}}]});
}
export async function mock(onCall=()=>{}){
  const counts={};let running=0,peak=0;
  const server=createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const body=Buffer.concat(chunks).toString(),data=JSON.parse(body);
    const system=data.messages?.[0]?.content??'';
    const kind=system.startsWith('Read the saved messages')?'memory':body.includes('trigger')?'wake':
      body.includes('00:00')?'schedule':system.startsWith('Reply in character.')?'chat':'diary';
    counts[kind]=(counts[kind]??0)+1;peak=Math.max(peak,++running);
    await onCall(kind,req.headers['x-fixture-version'],res);
    running--;
    if(res.writableEnded||res.destroyed)return;
    const schedule=['00','05','08','11','14','17','20','23'].map(h=>h+':00 walk '+h).join('\n');
    const content=kind==='schedule'?schedule:kind==='diary'?'Synthetic diary':kind==='memory'?'[]':
      kind==='chat'?'{"reply":"ok"}':'{"decision":"send","text":"Hello"}';
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({choices:[{message:{content}}],usage:{prompt_tokens:8,completion_tokens:3,total_tokens:11}}));
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  return {server,port:server.address().port,counts,peak:()=>peak};
}
