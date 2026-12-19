// Offline only. Run under the production UID, with no network and the application stopped.
import {openAuthority} from '../server/dist/business/authority.js';
import {ManagedBudget} from '../server/dist/business/managed-budget.js';
import {evidence} from '../server/dist/core/isolated-host.js';
import {ConfigRepository} from '../server/dist/b2/repository.js';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
const mode=process.argv[2],journal='/journal/journal';
if(!['init','verify'].includes(mode)||existsSync(journal)!==(mode==='verify'))throw Error('Invalid checkpoint operation');
const root='/state/business',config='/state/home/.local/share/snow-phone/config/language-model.sqlite3';
if(!existsSync(config)||readFileSync('/state/scope','utf8').trim()!=='prod')throw Error('Wrong scope');
const a=await openAuthority(root),models=new ConfigRepository(config);
try{
 const repo=a.repo;
 repo.assertBackgroundAuthority(a.guard,a.generation);
 if(repo.conversations.hasImportedHistory()||mode==='init'&&(repo.wakeManaged()||repo.dailyManaged()))throw Error('Existing worker ownership');
 const gate=new ManagedBudget(repo,models,Date.now,()=>false,()=>{},()=>false);
 if(gate.db.prepare("SELECT 1 FROM managed_calls WHERE state='sent'").get())throw Error('Unsettled bill');
 const seal=createHash('sha256').update(JSON.stringify(evidence(gate))).digest('hex');
 if(mode==='init'){
  if(gate.read()||gate.db.prepare('SELECT 1 FROM managed_calls').get())throw Error('Ledger already active');
  writeFileSync('/journal/initial',seal,{flag:'wx',mode:0o600,flush:true});
 }else{
  const row=JSON.parse(readFileSync(journal));
  if(row.id||row.seal!==seal)throw Error('Ledger mismatch');
 }
 console.log('Verified offline owner checkpoint');
}finally{a.repo.close();models.close()}
