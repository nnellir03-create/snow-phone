import {mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {promoteAccountHistory,separateHistoryTarget} from '../server/dist/business/promote-account-history.js';
import {openAuthority,publishCandidate} from '../server/dist/business/authority.js';

if(process.argv.length!==4)throw Error('Usage: node scripts/promote-account-history.mjs VERIFIED_ACCOUNT_BACKUP NEW_STAGING_DIRECTORY');
const source=resolve(process.argv[2]);
const stage=await separateHistoryTarget(source,process.argv[3]);
await mkdir(stage,{mode:0o700});
const output=join(stage,'candidate'),business=join(stage,'business');
const audit=await promoteAccountHistory(source,output);
await publishCandidate(business,output,audit);
const authority=await openAuthority(business);
try{
  if(authority.repo.conversations.hasImportedHistory())throw Error('Unverified candidate');
  console.log(JSON.stringify({promoted:audit.count,generation:authority.generation,switched:false}));
}finally{authority.repo.close();}
