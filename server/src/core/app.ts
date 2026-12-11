import {registerVoice} from './voice.ts';
import {registerImage} from './image.ts';
import {registerLocation} from './location.ts';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import type {IncomingMessage, ServerResponse} from 'node:http';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createB2} from '../b2/app.ts';
import {registerPrivateChat} from './private-chat.ts';
import type {TailnetAccess} from '../security.ts';

const require=createRequire(import.meta.url);
const legacyFile=new URL('../../../nellie-music.cjs',import.meta.url);
const clientFile=new URL('../../../ai/core-client.js',import.meta.url);
const phoneFile=new URL('../../../小手机.html',import.meta.url);

export function createCore({tailnet,timeouts,voiceTimeout,imageTimeout,...options}:Omit<Parameters<typeof createB2>[0],'core'>&{
  tailnet?:TailnetAccess;timeouts?:Parameters<typeof registerPrivateChat>[5];voiceTimeout?:number;imageTimeout?:number
}){
  const {handleLegacyRequest}=require(fileURLToPath(legacyFile)) as {
      handleLegacyRequest(req:IncomingMessage,res:ServerResponse):Promise<void>
    };
  return createB2({...options,core:{tailnet,register(app,access,headers){
    app.post('/api/v1/b2/settings-session',(req,reply)=>access.openFromSettings(req,reply));
    app.get('/ai/core-client.js',(_req,reply)=>reply.type('text/javascript; charset=utf-8')
      .send(readFileSync(clientFile,'utf8')));
    app.get('/nellie',(_req,reply)=>reply.removeHeader('Content-Security-Policy').type('text/html; charset=utf-8')
      .send(readFileSync(phoneFile)));
    registerVoice(app,access,options.repository.voice,options.transport,options.approveAddress,voiceTimeout);
    registerImage(app,access,options.repository.image,options.transport,options.approveAddress,imageTimeout);
    registerLocation(app,access,options.repository.location);
    registerPrivateChat(app,access,options.repository,options.transport,headers,timeouts);
  },serverFactory(handler){
    return createServer((req,res)=>{
      const route=req.url?.split('?')[0];
      if(route?.startsWith('/api/v1/b2/')||route?.startsWith('/model-settings/')||route==='/nellie'||route==='/ai/core-client.js'){
        handler(req,res);return;
      }
      void handleLegacyRequest(req,res).catch(()=>{
        if(!res.headersSent)res.writeHead(500).end();else res.destroy();
      });
    });
  }}});
}
