import {spawnSync} from 'node:child_process';
import {mkdtempSync,realpathSync,lstatSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';

const mode=process.argv[2];
const targets={
  all:['scripts/test-all.mjs'],
  ci:['scripts/test-all.mjs',process.argv[3]??'missing'],
  memory:['--test','server/tests/memory-stdio.mjs','server/tests/memory-races.mjs',
    'server/tests/memory-service.mjs','server/tests/memory-live.mjs','tests/memory-browser.cjs',
    'server/tests/recall-vault.mjs']
};
if(!Object.hasOwn(targets,mode))throw Error('Unknown test suite');
const base=realpathSync(tmpdir());
const dir=mkdtempSync(join(base,'snow-phone-suite-'));
const result=spawnSync(process.execPath,targets[mode],{
  env:{...process.env,TMP:dir,TEMP:dir,TMPDIR:dir,SNOW_PHONE_SHOTS:'',SNOW_PHONE_CALL_SHOTS:'',SNOW_PHONE_VOICE_SHOTS:'',SNOW_PHONE_IMAGE_SHOTS:''},stdio:'inherit'
});
if(result.error||result.signal||result.status!==0){
  console.error('Suite failed. Retained isolated test data for local inspection:',dir);
  process.exitCode=result.status||1;
}else{
  if(dirname(dir)!==base||lstatSync(dir).isSymbolicLink()||realpathSync(dir)!==dir)
    throw Error('Test root changed. Cleanup refused.');
  rmSync(dir,{recursive:true,maxRetries:4,retryDelay:250});
  console.log('Isolated test root removed.');
}
