import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

// Serve this file alone on a dedicated credential-free HTTPS origin.
export function page(parent,origin){
 for(const value of [parent,origin]){
  if(!/^https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(value)||new URL(value).origin!==value)throw Error('Expected canonical HTTPS origins');
 }
 if(parent===origin)throw Error('Verification must not share the app origin');
 const source=readFileSync(new URL('../netease-challenge.html',import.meta.url),'utf8');
 if(!source.includes('const parentOrigin=')||!source.includes('...message},parentOrigin)'))throw Error('Changed verification template');
 return source.replace(/^const parentOrigin=.*$/m,
  "const parentOrigin="+JSON.stringify(parent)+";const nonce=location.hash.slice(1);if(window===parent||location.origin!=="+JSON.stringify(origin)+"||!/^[-a-f0-9]{36}$/.test(nonce))throw Error('Unexpected frame');")
  .replace('...message},parentOrigin)','...message,nonce},parentOrigin)');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [parent,origin,dest]=process.argv.slice(2);
 writeFileSync(dest,page(parent,origin),{flag:'wx',mode:0o644});
}
