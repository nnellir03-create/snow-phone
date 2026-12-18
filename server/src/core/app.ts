import {registerMusic} from './private-music.ts';
import type {ManagedBudget} from '../business/managed-budget.ts';
import {CharacterWake,type WakeOptions} from './character-wake.ts';
import {CharacterDaily,type DailyOptions} from './character-daily.ts';
import {BackgroundQueue,registerBackground,type BackgroundRegistry} from './background.ts';
import {MemoryService} from '../memory/service.ts';
import {MemoryExtractor,MemoryWriter} from '../memory/jobs.ts';
import type {RuntimeConfig} from '../memory/ob.ts';
import {BrowserToolBridge,registerBrowserToolBridge} from './browser-tool-bridge.ts';
import {registerAppToolPolicy} from './app-tool-policy.ts';
import {registerVoice} from './voice.ts';
import {registerImage} from './image.ts';
import {registerLocation} from './location.ts';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import type {IncomingMessage, ServerResponse} from 'node:http';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {registerActivity} from './activity.ts';
import {fail} from '../contracts.ts';
import {registerPageRoutes} from '../business/page-routes.ts';
import type {openAuthority} from '../business/authority.ts';
import {registerBusinessProfiles} from '../business/profile-routes.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import {createB2} from '../b2/app.ts';
import {registerPrivateChat} from './private-chat.ts';
import type {TailnetAccess} from '../security.ts';

const require=createRequire(import.meta.url);
const legacyFile=new URL('../../../snow-phone-music.cjs',import.meta.url);
const clientFile=new URL('../../../ai/core-client.js',import.meta.url);
const phoneFile=new URL('../../../小手机.html',import.meta.url);

export function createCore({ownerRegister,chat,proxy,managedClose,managed,wake,daily,backgroundDispatch,memoryConfig,tailnet,timeouts,voiceTimeout,imageTimeout,syntheticToolBridge,authority,businessProfiles=authority?.repo,syntheticCharacterLife,syntheticSocial,...options}:Omit<Parameters<typeof createB2>[0],'core'>&{
  chat?:ReturnType<typeof import('./foreground.ts').foreground>;
  ownerRegister?:Awaited<ReturnType<typeof import('./owner-host.ts').ownerHost>>['options']['ownerRegister'];
  managedClose?:()=>void|Promise<void>;
  managed?:ManagedBudget|false;
  proxy?:NonNullable<ReturnType<typeof import('./private-proxy.ts').privateProxy>>;
  wake?:WakeOptions;
  daily?:DailyOptions;
  backgroundDispatch?:BackgroundRegistry;
  memoryConfig?:RuntimeConfig;
  authority?:Awaited<ReturnType<typeof openAuthority>>;
  businessProfiles?:ProfileRepository;
  syntheticCharacterLife?:boolean;
  syntheticSocial?:boolean;
  tailnet?:TailnetAccess;timeouts?:Parameters<typeof registerPrivateChat>[5];voiceTimeout?:number;imageTimeout?:number;syntheticToolBridge?:{deadlineMs?:number}
}){
  if(daily&&(!authority||!options.transport||!authority.repo.library))throw Error('Daily requires isolated authority and transport');
  if(!daily&&authority?.repo.dailyManaged())throw Error('Daily ownership must be explicitly retained');
  if(wake&&(!authority||!options.transport))throw Error('Wake requires isolated authority and transport');
  if(!wake&&authority?.repo.wakeManaged())throw Error('Wake ownership must be explicitly retained');
  if(wake||daily||backgroundDispatch){
    if(!authority||businessProfiles!==authority.repo)throw Error('Background jobs require a business authority');
    authority.repo.assertBackgroundAuthority(authority.guard,authority.generation);
  }
  if(syntheticToolBridge&&!options.transport)throw new Error('Synthetic tool bridge requires an injected transport');
  if((syntheticCharacterLife||syntheticSocial)&&(!businessProfiles||!options.transport))
    throw new Error('Synthetic character life requires an isolated repository and transport');
  // Sealed E3 imports have no provider consent. Only the synthetic host injects a transport.
  if(memoryConfig&&authority&&!options.transport&&authority.repo.conversations.hasImportedHistory()){
    options.transport=async()=>{throw Error('memory_external_access_disabled')};
  }
  const split=chat&&managed&&process.env.SP_BACKGROUND==='private-v1'&&process.env.SP_PAGE_ACTIVITY==='unix'&&
    process.env.SP_FOREGROUND==='chat-v1'&&process.env.SP_SCOPE==='prod'&&managedClose&&memoryConfig&&
    daily?.managed===managed&&wake?.managed===managed&&backgroundDispatch&&options.transport&&options.transport!==chat.transport;
  if(chat&&(!proxy||!authority||(!split&&(options.transport||managed||daily||wake||backgroundDispatch))||
    authority.repo.conversations.hasImportedHistory()))throw Error('Foreground access unavailable');
  const qwen=process.env.SP_QWEN_LINK;
  if(qwen!==undefined&&(qwen!=='tailnet-v1'||!chat||!proxy||process.env.SP_SCOPE!=='prod'))throw Error('Invalid transcription link');
  const {handleLegacyRequest}=require(fileURLToPath(legacyFile)) as {
      handleLegacyRequest(req:IncomingMessage,res:ServerResponse):Promise<void>
    };
  return createB2({...options,...chat,core:{privateOrigin:proxy?.origin,tailnet,businessProfiles:Boolean(businessProfiles),register(app,access,headers){
    // BEGIN IMMEDIATE excludes external writers. E3 flushes once on outer commit,
    // so each constructor still checks its own proof against the same pre-boot head.
    // Register hooks and invoke host callbacks only after the transaction commits.
    const initialize=()=>({
      memory:memoryConfig&&authority?new MemoryService(new MemoryWriter(authority.repo,memoryConfig,
        new MemoryExtractor(options.repository,options.transport,managed))):undefined,
      wakeWorker:wake&&authority?new CharacterWake(authority.repo,options.repository,options.transport!,wake):undefined,
      dailyWorker:daily&&authority?new CharacterDaily(authority.repo,options.repository,options.transport!,daily,Boolean(memoryConfig)):undefined
    });
    const {memory,wakeWorker,dailyWorker}=authority&&(wake||daily)
      ?authority.repo.transaction(initialize):initialize();
    if(authority){
      if(businessProfiles!==authority.repo)throw Error('Inconsistent business generation');
      app.addHook('onRequest',async req=>{
        authority.guard();
        if(req.method!=='GET'&&req.routeOptions.url?.startsWith('/api/v1/business/')&&req.headers['x-snow-phone-generation']!==authority.generation)
          return fail(409,'business_generation_conflict');
        if(/(?:\/|-)import$/.test(req.routeOptions.url??''))throw Error('Active generation is sealed');
      });
      if(wakeWorker){
        wakeWorker.register(app);
        app.addHook('preHandler',async req=>{
          if(req.routeOptions.url==='/api/v1/b2/language/:scene'&&(req.params as {scene:string}).scene==='habit-wake-up')
            return fail(409,'wake_managed');
        });
      }
      if(dailyWorker){
        dailyWorker.register(app,access);
        app.addHook('preHandler',async req=>{
          if(req.routeOptions.url==='/api/v1/b2/language/:scene'){
            const {scene}=req.params as {scene:string};
            if(scene.startsWith('character-')&&authority.repo.dailyManaged(scene.slice(10)))return fail(409,'daily_managed');
          }
        });
      }
      registerPageRoutes(app,access,authority.repo);
      if(backgroundDispatch)registerBackground(app,new BackgroundQueue(authority.repo,backgroundDispatch));

      for(const file of ['legacy-store.js','snapshot.js'])app.get('/storage/'+file,(_req,reply)=>
        reply.type('text/javascript; charset=utf-8').send(readFileSync(new URL('../../../storage/'+file,import.meta.url))));
      app.get('/ai/sqlite-page.js',(_req,reply)=>reply.type('text/javascript; charset=utf-8')
        .send(readFileSync(new URL('../../../ai/sqlite-page.js',import.meta.url))));
    }
    if(ownerRegister){if(!split)throw Error('Invalid budget mode');ownerRegister(app,access);}
    const policy=registerAppToolPolicy(app,access);
    const activityMode=process.env.SP_PAGE_ACTIVITY;
    if(activityMode!==undefined&&(activityMode!=='unix'||!proxy||!authority||process.env.SP_SCOPE!=='prod'))
      throw Error('Invalid activity mode');
    const admit=activityMode&&proxy?registerActivity(app,access,proxy.origin,'/run/sp-activity/activity.sock'):undefined;
    const music=process.env.SP_PRIVATE_MUSIC;
    const challenge=process.env.SP_MUSIC_CHALLENGE_ORIGIN;
    if(challenge!==undefined&&(!proxy||!music||!/^https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(challenge)||
      new URL(challenge).origin!==challenge||new URL(challenge).hostname===new URL(proxy.origin).hostname))
      throw Error('Invalid music verification origin');
    if(music!==undefined){
      if(!proxy||!authority||music!=='unix')throw Error('Unsafe music mode');
      registerMusic(app,access,proxy.origin,'/run/sp-music/music.sock');
    }
    const bridge=new BrowserToolBridge(policy,Boolean(syntheticToolBridge),syntheticToolBridge?.deadlineMs);
    if(businessProfiles)registerBusinessProfiles(app,access,businessProfiles,policy,bridge);
    if(managedClose)app.addHook('onClose',async()=>managedClose());
    memory?.register(app,access);
    app.post('/api/v1/b2/settings-session',(req,reply)=>access.openFromSettings(req,reply));
    app.get('/ai/core-client.js',(_req,reply)=>reply.type('text/javascript; charset=utf-8')
      .send((proxy?readFileSync(clientFile,'utf8').replace('/*private-origin*/false','location.origin==='+JSON.stringify(proxy.origin)):readFileSync(clientFile,'utf8'))+(syntheticCharacterLife
        ?'\nSnowPhoneModelClient.isolatedCharacterLife=SnowPhoneModelClient.characterLifeStore({source:"sqlite"});\n':'')
        +(syntheticSocial?'\nSnowPhoneModelClient.isolatedSocial=SnowPhoneModelClient.socialStore({source:"sqlite"});\n':'')));
    for(const path of authority?['/snow-phone','/nellie','/']:['/snow-phone','/nellie']){
      app.get(path,async(_req,reply)=>{
        const page=admit&&!proxy?.isHealth(_req.raw)?await admit():undefined;
        if(page)reply.header('Cache-Control','private, no-store');
        let html=readFileSync(phoneFile,'utf8');
        if(authority){
          const marker='const legacyStore=SnowPhoneLegacyStore.createStore();';
          if(!html.includes(marker))throw Error('Storage entry missing');
          const start=html.lastIndexOf('<script>',html.indexOf(marker));
          if(start<0)throw Error('Storage script missing');
          html=html.slice(0,start)+'<script src="/ai/sqlite-page.js"></script><script type="module">'+
            (page?'SnowPhoneModelClient.watchPage('+JSON.stringify(page)+');':'')+
              (qwen?'SnowPhoneModelClient.qwenLink=true;':chat?'SnowPhoneModelClient.remoteVoiceOnly=true;':'')+
              (music?'SnowPhoneModelClient.privateMusic=true;':'')+
          (challenge?'SnowPhoneModelClient.musicChallengeOrigin='+JSON.stringify(challenge)+';':'')+
            (ownerRegister?'SnowPhoneModelClient.ownerBudget=true;':'')+(wake?'SnowPhoneModelClient.wakeManaged=true;':'')+
            (daily?'SnowPhoneModelClient.dailyManaged='+JSON.stringify(Object.keys(daily.modes))+';':'')+
            (memory?'SnowPhoneModelClient.memoryEnabled=true;':'')+
            html.slice(start+8).replace(marker,'const legacyStore=await globalThis.openSnowPhonePage("'+authority.generation+'");');
        }
        return reply.removeHeader('Content-Security-Policy').type('text/html; charset=utf-8').send(html);
      });
    }
    registerVoice(app,access,options.repository.voice,chat?.transport??options.transport,chat?.approveAddress??options.approveAddress,voiceTimeout,Boolean(chat),Boolean(qwen));
    registerImage(app,access,options.repository.image,chat?.transport??options.transport,chat?.approveAddress??options.approveAddress,imageTimeout);
    registerLocation(app,access,options.repository.location);
    registerBrowserToolBridge(app,access,bridge);
    registerPrivateChat(app,access,options.repository,options.transport,headers,timeouts,bridge,memory,chat?.transport);
  },serverFactory(handler){
    return createServer((req,res)=>{
      if(proxy&&!proxy.accept(req)){res.writeHead(403).end();return;}
      const route=req.url?.split('?')[0];
      if((authority&&(route==='/'||route==='/ai/sqlite-page.js'||route==='/storage/legacy-store.js'||route==='/storage/snapshot.js'))||(businessProfiles&&route?.startsWith('/api/v1/business/'))||route?.startsWith('/api/v1/b2/')||route?.startsWith('/model-settings/')||route==='/snow-phone'||route==='/nellie'||route==='/ai/core-client.js'){
        handler(req,res);return;
      }
      if(proxy){res.writeHead(404).end();return;}
      if(authority){
        try{
          if(new URL(req.url??'','http://127.0.0.1').pathname==='/'){res.writeHead(404).end();return;}
        }catch{res.writeHead(400).end();return;}
      }
      void handleLegacyRequest(req,res).catch(()=>{
        if(!res.headersSent)res.writeHead(500).end();else res.destroy();
      });
    });
  }}});
}
