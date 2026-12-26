import {readFileSync} from 'node:fs';
import {phoneAssets,phoneScripts,readPhoneScript} from '../../snow-phone-music.cjs';

// Synthetic hosts bypass createCore, so they need the same static resources.
export {phoneAssets};
export function registerPhoneAssets(host){
  for(const url of phoneScripts.keys()){
    host.get(url,(_req,reply)=>reply.type('text/javascript; charset=utf-8').send(readPhoneScript(url)));
  }
  for(const [url,file] of phoneAssets){
    host.get(url,(_req,reply)=>reply
      .type(file.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8')
      .send(readFileSync(new URL('../../'+file,import.meta.url))));
  }
}
