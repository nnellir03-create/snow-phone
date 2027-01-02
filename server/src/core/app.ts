import {registerTokenBill} from './token-bill.ts';
import {CloudEmbeddings} from '../memory/cloud.ts';
import {captureTaskContext} from './account-tasks.ts';
import {PluginService} from './plugins.ts';
import {brotliCompress,brotliDecompress,constants,gzip} from 'node:zlib';
import {promisify} from 'node:util';
import {contact,type IdleClaim} from './account-jobs.ts';
import {registerTimedWork} from './timed-work.ts';
import {WakeService,wakeService} from './wake-service.ts';
import {bindActivityMemory} from './activity-context.ts';
import {registerMusic} from './private-music.ts';
import type {ManagedBudget} from '../business/managed-budget.ts';
import {gardenTarget} from './garden-write.ts';
import {gardenVisits} from './dream-garden.ts';
import {archiveAction,archiveTargets} from './archive-write.ts';
import {roleReads,trialRole} from './role-read.ts';
import {AgentGate} from './agent-resources.ts';
import {accountAgents} from './agent-runtime.ts';
import {CharacterWake,type WakeOptions} from './character-wake.ts';
import {CharacterDaily,type DailyOptions} from './character-daily.ts';
import {BackgroundQueue,registerBackground,type BackgroundRegistry} from './background.ts';
import {MemoryService} from '../memory/service.ts';
import {MemoryExtractor,MemoryWriter} from '../memory/jobs.ts';
import type {RuntimeConfig} from '../memory/ob.ts';
import {generationConfig} from './app-tool-usage.ts';
import {TrialPlayer,playback,localActions,type LocalWrite} from './local-write.ts';
import {CalendarTrialRepository} from './app-tool-executor.ts';
import {BrowserToolBridge,registerBrowserToolBridge} from './browser-tool-bridge.ts';
import {registerAppToolPolicy,forumReads,type ForumRead,phoneApps,type PhonePilot} from './app-tool-policy.ts';
import {registerVoice} from './voice.ts';
import {registerImage} from './image.ts';
import {registerLocation} from './location.ts';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import type {IncomingMessage, ServerResponse} from 'node:http';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {registerActivity} from './activity.ts';
import {evaluateNote,noteRequest} from './independent-notes.ts';
import {fail,parse,ServiceError} from '../contracts.ts';
import {registerAccountHistory} from '../business/conversation-routes.ts';
import {registerPageRoutes} from '../business/page-routes.ts';
import type {openAuthority} from '../business/authority.ts';
import {registerAmber} from '../business/amber.ts';
import {registerBusinessProfiles} from '../business/profile-routes.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import {createB2} from '../b2/app.ts';
import {SenseAccess} from './sense.ts';
import type {SenseHub} from './sense-device.ts';
import {registerPrivateChat} from './private-chat.ts';
import type {TailnetAccess} from '../security.ts';

const require=createRequire(import.meta.url);
const legacyFile=new URL('../../../snow-phone-music.cjs',import.meta.url);
const clientFile=new URL('../../../ai/core-client.js',import.meta.url);
const decodeFont=promisify(brotliDecompress);
const encodeBrotli=promisify(brotliCompress),encodeGzip=promisify(gzip);
const startupReads=new Set(['/','/snow-phone','/nellie','/ai/core-client.js','/ai/sqlite-page.js',
  '/ai/amber.css','/ai/amber.js','/ai/amber-view.js','/storage/legacy-store.js','/storage/snapshot.js',
  ...['profiles','desktop-role','messages','conversation-window','message','archived-messages','calls','character-life','remaining-apps','social']
    .map(name=>'/api/v1/business/'+name)]);
const fontAssets=new Map<string,()=>Buffer>([
  ['/fonts/roboto.ttf',()=>readFileSync(new URL('../../../fonts/roboto.ttf.br',import.meta.url))],
  ['/fonts/manrope.woff2',()=>readFileSync(new URL('../../../fonts/manrope.woff2.br',import.meta.url))],
  ['/fonts/xihei.ttf',()=>readFileSync(new URL('../../../fonts/xihei.ttf.br',import.meta.url))],
  ['/fonts/orbitron.ttf',()=>readFileSync(new URL('../../../fonts/orbitron.ttf.br',import.meta.url))],
  ['/fonts/zcoolqingkehuangyou.ttf',()=>readFileSync(new URL('../../../fonts/zcoolqingkehuangyou.ttf.br',import.meta.url))],
  ['/fonts/robotomono.ttf',()=>readFileSync(new URL('../../../fonts/robotomono.ttf.br',import.meta.url))],
  ['/fonts/smile.woff2',()=>readFileSync(new URL('../../../fonts/smile.woff2.br',import.meta.url))],
  ['/fonts/LICENSES.txt',()=>readFileSync(new URL('../../../fonts/LICENSES.txt',import.meta.url))]
]);
const phoneFile=new URL('../../../小手机.html',import.meta.url);

export function createCore({syntheticLegacyTurns,senseHub,notifications,accountTicket,accountId,accountClaim,accountActive,memoryScan,memoryDispatch,ownerRegister,chat,syntheticTask,syntheticRoleRead,syntheticLocalWrite,syntheticServerCalendar,syntheticNoteRead,syntheticPhoneRead,syntheticForumRead,syntheticMusicListPilot=false,syntheticGardenPilot,syntheticSchedulePilot=false,agentLimits,syntheticToolSecurity,syntheticCalendarPilot=false,proxy,managedClose,managed,wake,daily,backgroundDispatch,memoryConfig,tailnet,timeouts,voiceTimeout,imageTimeout,syntheticToolBridge,authority,businessProfiles=authority?.repo,syntheticCharacterLife,syntheticSocial,...options}:Omit<Parameters<typeof createB2>[0],'core'>&{
  /** Historical protocol fixtures only. Never read from requests or persisted settings. */
  syntheticLegacyTurns?:true;
  senseHub?:SenseHub;
  notifications?:import('./notifications.ts').NotificationHub;
  accountId?:string;
  memoryScan?:(scan:()=>Set<string>)=>void;
  memoryDispatch?:(token:string)=>Set<string>|undefined;
  accountTicket?:(body:unknown)=>{token:string};
  accountClaim?:IdleClaim;
  accountActive?:(req:import('fastify').FastifyRequest)=>boolean;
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
  agentLimits?:import('./agent-resources.ts').AgentLimits;
  syntheticToolSecurity?:import('./app-tool-guard.ts').SyntheticToolSecurity;
  syntheticTask?:import('./agent-task.ts').TaskPilot;
  syntheticLocalWrite?:LocalWrite;
  syntheticServerCalendar?:boolean;
  syntheticRoleRead?:import('./role-read.ts').RoleRead;
  syntheticNoteRead?:import('./note-scope.ts').NotePilot;
  syntheticPhoneRead?:Omit<PhonePilot,'role'>;
  syntheticForumRead?:ForumRead;
  syntheticMusicListPilot?:boolean;
  syntheticGardenPilot?:'get_garden_status'|'get_garden_tasks';
  syntheticSchedulePilot?:boolean;
  syntheticCalendarPilot?:boolean|'get_upcoming_events';tailnet?:TailnetAccess;timeouts?:Parameters<typeof registerPrivateChat>[5];voiceTimeout?:number;imageTimeout?:number;syntheticToolBridge?:{deadlineMs?:number}
}){
  if(accountId&&(managed||wake||daily||backgroundDispatch))throw Error('Account work requires a live page');
  if(syntheticLegacyTurns&&!options.transport&&!chat?.transport)throw Error('Legacy turn fixtures require an isolated transport');
  if(daily&&(!authority||!options.transport||!authority.repo.library))throw Error('Daily requires isolated authority and transport');
  if(!daily&&authority?.repo.dailyManaged())throw Error('Daily ownership must be explicitly retained');
  if(wake&&(!authority||!options.transport))throw Error('Wake requires isolated authority and transport');
  if(!wake&&authority?.repo.wakeManaged())throw Error('Wake ownership must be explicitly retained');
  if(wake||daily||backgroundDispatch){
    if(!authority||businessProfiles!==authority.repo)throw Error('Background jobs require a business authority');
    authority.repo.assertBackgroundAuthority(authority.guard,authority.generation);
  }
  if(syntheticToolSecurity&&(!options.transport||syntheticToolBridge||authority||wake||daily||backgroundDispatch))throw Error('Strict tools require an isolated host');
  if(syntheticTask!==undefined&&(!syntheticTask||!syntheticToolSecurity||!['garden','calendar','memory'].includes(syntheticTask.kind)||
    typeof syntheticTask.accept!=='function'||typeof syntheticTask.report!=='function'||typeof syntheticTask.stream!=='boolean'||
    (syntheticTask.kind==='memory'?!!syntheticLocalWrite||!(syntheticTask.service instanceof MemoryService)||
      typeof syntheticTask.allows!=='function'||!['calendar','music'].includes(syntheticTask.app)||
      (syntheticTask.app==='music'?!syntheticMusicListPilot:!!syntheticMusicListPilot):syntheticTask.kind==='garden'?!!syntheticLocalWrite:
      syntheticLocalWrite?.action!=='calendar'||!!syntheticLocalWrite.generation||typeof syntheticTask.version!=='function'||
      !syntheticTask.event||!['saved','notSaved','unknown'].every(key=>{
        const text=syntheticTask.messages?.[key as keyof typeof syntheticTask.messages];
        return typeof text==='string'&&text.trim().length>0&&text.length<=256;
      }))||syntheticRoleRead||syntheticNoteRead||syntheticServerCalendar||syntheticPhoneRead||syntheticForumRead||
    syntheticCalendarPilot||(syntheticMusicListPilot&&syntheticTask.kind!=='memory')||syntheticSchedulePilot||syntheticGardenPilot||businessProfiles||syntheticSocial||
    syntheticCharacterLife||proxy||managed||memoryConfig))throw Error('Tasks require exclusive strict isolation');
  const taskPilot=syntheticTask&&Object.freeze(syntheticTask.kind==='calendar'?
    {...syntheticTask,event:Object.freeze({...syntheticTask.event}),messages:Object.freeze({...syntheticTask.messages})}:{...syntheticTask});
  if(syntheticLocalWrite!==undefined&&(!syntheticLocalWrite||!localActions.includes(syntheticLocalWrite.action)||
    playback(syntheticLocalWrite.action)!==(syntheticLocalWrite.player instanceof TrialPlayer)||syntheticSocial||
    typeof syntheticLocalWrite.read!=='function'||typeof syntheticToolSecurity?.version!=='function'||
    typeof syntheticToolSecurity.confirm!=='function'||syntheticCalendarPilot||syntheticSchedulePilot||syntheticGardenPilot||
    syntheticNoteRead||syntheticMusicListPilot||syntheticPhoneRead||syntheticForumRead||businessProfiles||memoryConfig))
    throw Error('Local writes require exclusive strict isolation, confirmation and readback');
  const garden=syntheticLocalWrite?.action==='care'?gardenTarget.parse(syntheticLocalWrite.garden):undefined;
  const target=archiveAction(syntheticLocalWrite?.action)?archiveTargets.parse(syntheticLocalWrite?.target):undefined;
  if(target&&target.kind!==syntheticLocalWrite?.action)throw Error('Mismatched archive target');
  const generation=syntheticLocalWrite?.generation===undefined?undefined:
    generationConfig(syntheticLocalWrite.generation,syntheticLocalWrite.action);
  if(syntheticLocalWrite?.action==='refresh'&&!generation)throw Error('Refresh requires isolated generation');
  const localWrite=syntheticLocalWrite?Object.freeze({...syntheticLocalWrite,generation,target,garden}):undefined;
  if(syntheticServerCalendar&&(syntheticServerCalendar!==true||syntheticCalendarPilot!==true||!syntheticToolSecurity||
    !syntheticCharacterLife||!(businessProfiles instanceof CalendarTrialRepository)||syntheticSocial||memoryConfig))
    throw Error('Server calendar requires strict isolated in-memory character life');
  const serverCalendar=syntheticServerCalendar&&businessProfiles instanceof CalendarTrialRepository?businessProfiles:undefined;
  if(syntheticRoleRead!==undefined&&(!syntheticRoleRead||!roleReads.includes(syntheticRoleRead.name)||
    !trialRole(syntheticRoleRead.role)||typeof syntheticRoleRead.scope!=='function'||!syntheticToolSecurity||
    syntheticNoteRead||syntheticLocalWrite||syntheticServerCalendar||syntheticCharacterLife||syntheticSocial||
    businessProfiles||memoryConfig||syntheticForumRead||syntheticPhoneRead||syntheticMusicListPilot||
    syntheticCalendarPilot||syntheticSchedulePilot||syntheticGardenPilot))throw Error('Role reads require exclusive strict isolation');
  const reader=syntheticRoleRead?Object.freeze({...syntheticRoleRead}):undefined;
  if(syntheticNoteRead!==undefined&&(!syntheticNoteRead||!['legacy','sdk'].includes(syntheticNoteRead.engine)||
    typeof syntheticNoteRead.scope!=='function'||!syntheticToolSecurity||syntheticForumRead!==undefined||
    syntheticPhoneRead!==undefined||syntheticMusicListPilot||syntheticCalendarPilot||syntheticSchedulePilot||syntheticGardenPilot))
    throw Error('Shared notes require an exclusive strict scoped host');
  if(syntheticPhoneRead!==undefined&&(!syntheticPhoneRead||!phoneApps.includes(syntheticPhoneRead.app)||
    typeof syntheticPhoneRead.allows!=='function'||!syntheticToolSecurity||syntheticForumRead!==undefined||
    syntheticMusicListPilot||syntheticCalendarPilot||syntheticSchedulePilot||syntheticGardenPilot))
    throw Error('Phone inspection requires one scoped app and exclusive strict isolation');
  const phonePilot=syntheticPhoneRead?{...syntheticPhoneRead,role:'synthetic-f3-phone'}:undefined;
  if(syntheticForumRead!==undefined&&(!forumReads.includes(syntheticForumRead)||!syntheticToolSecurity||
    syntheticMusicListPilot||syntheticCalendarPilot||syntheticSchedulePilot||syntheticGardenPilot))
    throw Error('Forum pilot requires one read and exclusive strict isolation');
  const forumPilot=syntheticForumRead?{role:'synthetic-f3-forum',action:syntheticForumRead}:undefined;
  if(syntheticMusicListPilot&&(!syntheticToolSecurity||syntheticCalendarPilot||syntheticSchedulePilot||syntheticGardenPilot))
    throw Error('Music list pilot requires exclusive strict isolation');
  const musicListRole=syntheticMusicListPilot?'synthetic-f3-music':undefined;
  if(syntheticGardenPilot!==undefined&&(!syntheticToolSecurity||syntheticCalendarPilot||syntheticSchedulePilot||
    !['get_garden_status','get_garden_tasks'].includes(syntheticGardenPilot)))
    throw Error('Garden pilot requires one garden read and exclusive strict isolation');
  if(syntheticSchedulePilot&&(!syntheticToolSecurity||syntheticCalendarPilot))
    throw Error('Schedule pilot requires exclusive strict isolation');
  if(syntheticCalendarPilot==='get_upcoming_events'&&!syntheticToolSecurity)throw Error('Upcoming events require strict tools');
  if(syntheticCalendarPilot&&(!options.transport||syntheticToolBridge||authority||daily||wake))throw Error('Calendar pilot requires an isolated mock host');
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
  const {handleLegacyRequest,accountMemorySource,phoneAssets:baseAssets,phoneScripts,readPhoneScript,httpPhonePage}=require(fileURLToPath(legacyFile)) as {
      phoneAssets:ReadonlyMap<string,string>;
      phoneScripts:ReadonlyMap<string,readonly string[]>;
      accountMemorySource(source:string):string;
      readPhoneScript(url:string,account:boolean):Buffer;
      httpPhonePage(source:string):string;
      handleLegacyRequest(req:IncomingMessage,res:ServerResponse):Promise<void>
    };
  const phoneAssets=new Map(baseAssets);
  phoneAssets.set('/frontend/chat-document.js','frontend/chat-document.js');
  phoneAssets.set('/frontend/pdf.mjs','server/node_modules/pdfjs-dist/build/pdf.min.mjs');
  phoneAssets.set('/frontend/pdf.worker.mjs','server/node_modules/pdfjs-dist/build/pdf.worker.min.mjs');
  phoneAssets.set('/frontend/zip.mjs','server/node_modules/fflate/esm/browser.js');
  let embeddingMemory:MemoryService|undefined;
  return createB2({...options,...chat,core:{checkEmbedding(owner,scope){
    if(!embeddingMemory)return fail(403,'memory_forbidden');
    embeddingMemory.checkEmbedding(owner,scope);
  },privateOrigin:proxy?.origin,tailnet,businessProfiles:Boolean(businessProfiles),register(app,access,headers){
    // BEGIN IMMEDIATE excludes external writers. E3 flushes once on outer commit,
    // so each constructor still checks its own proof against the same pre-boot head.
    // Register hooks and invoke host callbacks only after the transaction commits.
    const limits=wake?.managed?{...agentLimits,concurrency:1}:agentLimits;
    const agents=accountId&&authority?accountAgents(authority.repo,limits):new AgentGate(limits);
    const initialize=()=>{
      const memory=(accountId||memoryConfig)&&authority?new MemoryService(new MemoryWriter(authority.repo,memoryConfig,
        new MemoryExtractor(options.repository,accountId?chat?.transport:options.transport,accountId?undefined:managed),undefined,!!accountId),
        undefined,accountId&&chat?.transport?new CloudEmbeddings(options.repository,chat.transport):undefined):undefined;
      return {memory,
        wakeWorker:wake&&authority?new CharacterWake(authority.repo,options.repository,options.transport!,wake,agents,memory):undefined,
        dailyWorker:daily&&authority?new CharacterDaily(authority.repo,options.repository,options.transport!,daily,Boolean(memoryConfig)):undefined
      };
    };
    const {memory,wakeWorker,dailyWorker}=authority&&(wake||daily)
      ?authority.repo.transaction(initialize):initialize();
    if(accountId&&memory)bindActivityMemory(memory);
    if(authority){
      if(businessProfiles!==authority.repo)throw Error('Inconsistent business generation');
      // Account page reads only. Leave credentials, task streams, media, errors and ranges untouched.
      if(accountId)app.addHook('onSend',async(req,reply,body)=>{
        const route=req.routeOptions.url;
        if(req.method!=='GET'||!route||route.endsWith('.webp')||route.endsWith('.mp3')||route.endsWith('.woff2')||
           !startupReads.has(route)&&!phoneAssets.has(route)&&!phoneScripts.has(route)||
           reply.statusCode!==200||req.headers.range||reply.hasHeader('Content-Encoding')||
           typeof body!=='string'&&!Buffer.isBuffer(body)||Buffer.byteLength(body)<2048)return body;
        reply.header('Cache-Control','private, no-store').header('Vary','Accept-Encoding');
        const accepted=(req.headers['accept-encoding']??'').toLowerCase().split(',').map(value=>value.trim());
        const encoding=accepted.includes('br')?'br':accepted.includes('gzip')?'gzip':undefined;
        if(!encoding)return body;
        const packed=encoding==='br'?await encodeBrotli(body,{params:{[constants.BROTLI_PARAM_QUALITY]:4}}):
          await encodeGzip(body,{level:4});
        if(packed.length>=Buffer.byteLength(body))return body;
        reply.removeHeader('Content-Length').header('Content-Encoding',encoding);
        return packed;
      });
      if(accountId)app.addHook('preHandler',async req=>{await captureTaskContext(req.raw,req.body,role=>{
        const head=authority.repo.pageHead();
        return head&&{...head,autonomous:wakeService(authority.repo)?.enabled(role)===true};
      })});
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
      if(backgroundDispatch)registerBackground(app,new BackgroundQueue(authority.repo,backgroundDispatch));

      for(const file of ['legacy-store.js','snapshot.js'])app.get('/storage/'+file,(_req,reply)=>
        reply.type('text/javascript; charset=utf-8').send(readFileSync(new URL('../../../storage/'+file,import.meta.url))));
      // The private entry never falls through to the legacy static server.
      app.get('/book-engine/foliate.mjs',(_req,reply)=>reply.type('text/javascript; charset=utf-8')
        .send(readFileSync(new URL('../../../book-engine/foliate.mjs',import.meta.url))));
      app.get('/voice-runtime/speech-segmenter.mjs',(_req,reply)=>reply.type('text/javascript; charset=utf-8')
        .send(readFileSync(new URL('../../../voice-runtime/speech-segmenter.mjs',import.meta.url))));
      app.get('/ai/sqlite-page.js',(_req,reply)=>reply.type('text/javascript; charset=utf-8')
        .send(readFileSync(new URL('../../../ai/sqlite-page.js',import.meta.url))));
    }
    if(ownerRegister){if(!split)throw Error('Invalid budget mode');ownerRegister(app,access);}
    // Account sessions share foreground grants only within their own business database.
    if(accountTicket&&accountActive&&authority)app.post('/api/v1/business/data-ticket',{bodyLimit:1024},async req=>{
      access.authorize(req);
      if(!accountActive(req))return fail(401,'session_required');
      return accountTicket(req.body);
    });
    const hasAccount=!!accountId&&!!authority&&!!accountActive;
    const accountTools=hasAccount&&!!chat;
    const grants=ownerRegister||accountTools?authority?.repo.appGrants(accountTools):undefined;
    if(notifications&&hasAccount){
      app.post('/api/v1/business/notifications',{bodyLimit:8192},async req=>{
        access.authorize(req);
        if(!accountActive(req))return fail(401,'session_required');
        return notifications.manage(req,accountId,authority.repo.watermark()!);
      });
    }
    const plugins=accountTools?new PluginService(authority.repo,chat,
      (role,name)=>notifications?.plugin(accountId,role,name)):undefined;
    if(plugins&&accountActive)plugins.register(app,access,accountActive);
    const policy=registerAppToolPolicy(app,access,Boolean(syntheticToolSecurity),musicListRole,forumPilot,phonePilot,
      Boolean(syntheticNoteRead),Boolean(serverCalendar),localWrite?.action,Boolean(generation),reader,grants,
      Boolean(authority&&!syntheticToolSecurity));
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
      registerMusic(app,access,proxy.origin,accountId?'/run/sp-music/accounts.sock':'/run/sp-music/music.sock',accountId);
    }
    const bridge=new BrowserToolBridge(policy,Boolean(syntheticToolBridge),syntheticToolBridge?.deadlineMs??(grants?55000:undefined),
      syntheticToolSecurity&&{...syntheticToolSecurity,audit:syntheticToolSecurity.audit??(row=>app.log.info(row,'tool audit'))},serverCalendar,localWrite);
    const sense=senseHub&&hasAccount?
      new SenseAccess(senseHub,accountId,authority.repo,accountActive):undefined;
    const staticMedia=(url:string,mime:string,load:()=>Buffer)=>app.get(url,(_req,reply)=>
      reply.header('Cache-Control','private, no-store').type(mime).send(load()));
    const amber=accountTools?registerAmber(app,access,authority.repo):undefined;
    if(amber){
      const assets=new Map([
        ['amber-view.js','text/javascript'],['amber.js','text/javascript'],['amber.css','text/css'],
        ['amber/bar-scene-view.jpg','image/jpeg']
      ]);
      for(let i=0;i<14;i++)assets.set('amber/spirit-'+i+'.jpg','image/jpeg');
      for(const [file,mime] of assets){
        const load=()=>readFileSync(new URL(file,clientFile));
        if(mime==='image/jpeg')staticMedia('/ai/'+file,mime,load);
        else app.get('/ai/'+file,(_req,reply)=>reply.type(mime).send(load()));
      }
    }
    if(accountTools){
      const bill=options.repository.enableBill(id=>{
        const row=authority.repo.get('char',id);
        if(!row)return;
        const role=JSON.parse(row.payload);
        const label=role.nickname||role.name;
        return typeof label==='string'?label.slice(0,100):undefined;
      });
      registerTokenBill(app,access,accountActive,bill);
    }
    const visits=accountTools&&accountClaim?gardenVisits(authority.repo,options.repository,chat.transport):undefined;
    if(accountTools&&accountClaim&&visits){
      const autonomous=wakeService(authority.repo)??new WakeService(authority.repo,options.repository);
      autonomous.register(app,access,accountActive,(req,role)=>!!sense?.outreach(req,role),chat.transport);
      registerTimedWork(app,access,authority.repo,accountActive,sense);
      app.post('/api/v1/b2/note-evaluate',{bodyLimit:2048},async(req,reply)=>{
        access.authorize(req);
        if(!accountActive(req))return fail(401,'session_required');
        const task=parse(noteRequest,req.body);
        const stop=new AbortController();
        reply.raw.once('close',()=>stop.abort());
        await evaluateNote({repo:authority.repo,models:options.repository,transport:chat.transport},task,
          stop.signal,()=>accountActive(req)&&!reply.raw.destroyed);
        return {pageHead:authority.repo.pageHead()};
      });
      app.post('/api/v1/b2/garden-care',{bodyLimit:1024},async req=>{
        access.authorize(req);
        if(!accountActive(req))return fail(401,'session_required');
        return visits.care(req.body,access.authorizedSession(req).id);
      });
      app.post('/api/v1/b2/garden-visit',{bodyLimit:1024},async(req,reply)=>{
        access.authorize(req);
        if(reply.raw.destroyed)return {};
        const stop=new AbortController();
        reply.raw.once('close',()=>stop.abort());
        return visits.visit(req.body,()=>accountActive(req),stop.signal,access.authorizedSession(req).id);
      });
      sense?.register(app,access,options.repository,chat.transport,memory,plugins,accountClaim,!syntheticLegacyTurns);
      app.post('/api/v1/b2/account-wake',async(req,reply)=>{
        access.authorize(req);
        if(reply.raw.destroyed)return {};
        const stop=new AbortController();
        reply.raw.once('close',()=>stop.abort());
        return contact(req.body,authority.repo,options.repository,chat.transport,accountClaim,()=>accountActive(req)&&!stop.signal.aborted,
          role=>sense?.outreach(req,role),stop.signal,amber,access.authorizedSession(req).id,plugins,!syntheticLegacyTurns);
      });
    }
    if(accountTools)registerAccountHistory(app,access,authority.repo.conversations,accountActive);
    if(authority)registerPageRoutes(app,access,authority.repo,bridge,visits?.consumeWrite,id=>{
      try{options.repository.bill?.result(id,'saved',true,undefined,'garden-visit');}
      catch{/* Billing is best effort. A committed write must still return its receipt. */}
    });
    if(businessProfiles)registerBusinessProfiles(app,access,businessProfiles,policy,bridge);
    if(managedClose)app.addHook('onClose',async()=>managedClose());
    if(hasAccount)embeddingMemory=memory;
    memory?.register(app,access,hasAccount?{
      live:accountActive,registerScan:memoryScan,dispatch:memoryDispatch,
      organize:()=>{
        try{options.repository.snapshot(undefined,'memory-organize');return true}catch{return false}
      },
      ready:req=>{
        if(!accountActive(req))return false;
        if(!options.repository.hasMemoryRoutes()){
          try{options.repository.snapshot()}
          catch(error){
            // A stale device can poll before the account has an active model.
            if(error instanceof ServiceError&&error.code==='llm_not_configured')return false;
            throw error;
          }
        }
        return true;
      },
      allowed:role=>JSON.parse(authority.repo.get('char',role)?.payload??'{}').permissions?.[13]===true
    }:undefined);
    app.post('/api/v1/b2/settings-session',(req,reply)=>access.openFromSettings(req,reply));
    for(const url of phoneScripts.keys())app.get(url,(_req,reply)=>
      reply.type('text/javascript; charset=utf-8').send(readPhoneScript(url,!!accountId)));
    for(const [url,file] of phoneAssets){
      if(accountId&&file==='frontend/memory-letters.js')continue;
      if(file.endsWith('.webp')||file.endsWith('.mp3')){
        staticMedia(url,file.endsWith('.webp')?'image/webp':'audio/mpeg',()=>readFileSync(new URL(file,phoneFile)));
        continue;
      }
      app.get(url,(_req,reply)=>reply.type(file.endsWith('.woff2')?'font/woff2':
        file.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8')
        .send(accountId&&file.startsWith('frontend/memory-')&&file.endsWith('.js')?
          accountMemorySource(readFileSync(new URL(file,phoneFile),'utf8')):readFileSync(new URL(file,phoneFile))));
    }
    app.get('/ai/core-client.js',(_req,reply)=>reply.type('text/javascript; charset=utf-8')
      .send((proxy?readFileSync(clientFile,'utf8').replace('/*private-origin*/false','location.origin==='+JSON.stringify(proxy.origin)):readFileSync(clientFile,'utf8'))+(syntheticCharacterLife
        ?'\nSnowPhoneModelClient.isolatedCharacterLife=SnowPhoneModelClient.characterLifeStore({source:"sqlite"});\n':'')
        +(syntheticSocial?'\nSnowPhoneModelClient.isolatedSocial=SnowPhoneModelClient.socialStore({source:"sqlite"});\n':'')));
    // The PRIVATE edge authenticates manifest and icon requests like any other page asset.
    app.get('/snow-phone.webmanifest',(_req,reply)=>{
      const start=authority?'/':'/snow-phone';
      return reply.type('application/manifest+json; charset=utf-8').send(JSON.stringify({
        id:start,start_url:start,scope:'/',name:'Snow Phone',short_name:'Snow Phone',
        display:'standalone',theme_color:'#ffffff',background_color:'#ffffff',
        icons:[192,512].map(size=>({src:'/snow-phone-icon-'+size+'.png',
          sizes:size+'x'+size,type:'image/png',purpose:'any maskable'}))
      }));
    });
    for(const [url,load] of fontAssets)app.get(url,async(req,reply)=>{
      const bytes=load();
      if(url.endsWith('.txt'))return reply.type('text/plain; charset=utf-8').send(bytes);
      reply.header('Cache-Control','private, max-age=604800').header('Vary','Accept-Encoding')
        .type(url.endsWith('.woff2')?'font/woff2':'font/ttf');
      if(/(?:^|,)\s*br\s*(?:,|$)/i.test(req.headers['accept-encoding']??'')){
        return reply.header('Content-Encoding','br').send(bytes);
      }
      return reply.send(await decodeFont(bytes));
    });
    for(const [url,icon] of phoneIcons)staticMedia(url,'image/png',()=>icon);
    for(const path of authority?['/snow-phone','/nellie','/']:['/snow-phone','/nellie']){
      app.get(path,async(_req,reply)=>{
        const page=admit&&!proxy?.isHealth(_req.raw)?await admit():undefined;
        if(page)reply.header('Cache-Control','private, no-store');
        let html=httpPhonePage(readFileSync(phoneFile,'utf8').replaceAll('\r\n','\n'));
        if(accountId){
          if(amber)html=html.replace('<title>Snow Phone</title>','<title>Snow Phone</title><link rel="stylesheet" href="/ai/amber.css"><script src="/ai/amber-view.js"></script><script src="/ai/amber.js"></script>');
          html=html.replace('<title>Snow Phone</title>',`<script>
            (()=>{
              const panel=document.createElement('div');
              panel.id='snow-startup';
              panel.setAttribute('role','status');
              panel.style.cssText='position:fixed;inset:0;z-index:2147483647;background:white;color:#344054;display:grid;place-content:center;text-align:center;gap:16px;font:16px system-ui';
              panel.textContent='正在打开小手机…';
              document.documentElement.append(panel);
              let blocked=false;
              const failed=()=>{
                blocked=true;
                panel.textContent='暂时无法打开，请检查连接后重试。';
                const link=document.createElement('a');
                link.href='/';link.textContent='重试或重新登录';panel.append(link);
              };
              const timeout=setTimeout(failed,30000);
              const broken=event=>{if(event.target instanceof HTMLScriptElement)failed()};
              addEventListener('error',broken,true);
              window.snowStartup={failed,get blocked(){return blocked},ready(){
                if(blocked)return;
                clearTimeout(timeout);removeEventListener('error',broken,true);panel.remove();
              }};
            })();
          </script><title>Snow Phone</title>`);
          if(!/^[0-9a-f-]{36}$/.test(accountId))throw Error('Invalid account');
          const cursor=memory?' data-memory-after="'+memory.pageCursor()+'"':'';
          const interactive=!proxy?.isHealth(_req.raw);
          if(interactive&&authority)wakeService(authority.repo)?.observePage(Date.now());
          const gardenPage=visits&&interactive?' data-garden-page="'+visits.issue()+'"':'';
          html=html.replace('<title>Snow Phone</title>','<title>Snow Phone</title><meta name="snow-account" content="'+accountId+'" data-opened-at="'+Date.now()+'"'+cursor+gardenPage+'><script src="/account-client.js"></script>');
        }
        if(authority){
          const marker='const legacyStore=SnowPhoneLegacyStore.createStore();';
          if(!html.includes(marker))throw Error('Storage entry missing');
          const start=html.lastIndexOf('<script>',html.indexOf(marker));
          if(start<0)throw Error('Storage script missing');
          if(accountId)html=html.replace(/<\/script>\s*<\/html>/,'\nglobalThis.snowStartup.ready();\n}catch{globalThis.snowStartup.failed()}\n</script>\n</html>');
          html=html.slice(0,start)+'<script src="/ai/sqlite-page.js"'+(accountId?' data-generation="'+authority.generation+'"':'')+'></script><script type="module">'+
            (accountId?'try{if(!globalThis.snowAccount||!globalThis.snowStartup.verified||globalThis.snowStartup.blocked)throw Error("account_unavailable");':'')+(page?'SnowPhoneModelClient.watchPage('+JSON.stringify(page)+');':'')+
              (qwen?'SnowPhoneModelClient.qwenLink=true;':chat?'SnowPhoneModelClient.remoteVoiceOnly=true;':'')+
              (music?'SnowPhoneModelClient.privateMusic=true;':'')+
          (challenge?'SnowPhoneModelClient.musicChallengeOrigin='+JSON.stringify(challenge)+';':'')+
            (accountTools?'SnowPhoneModelClient.accountTools=true;':'')+
            (ownerRegister?'SnowPhoneModelClient.ownerBudget=true;':'')+(wake?'SnowPhoneModelClient.wakeManaged=true;':'')+
            (daily?'SnowPhoneModelClient.dailyManaged='+JSON.stringify(Object.keys(daily.modes))+';':'')+
            (memory?'SnowPhoneModelClient.memoryEnabled=true;':'')+
            html.slice(start+8).replace(marker,'const legacyStore=await globalThis.openSnowPhonePage("'+authority.generation+'");');
        }
        return reply.removeHeader('Content-Security-Policy').type('text/html; charset=utf-8').send(html);
      });
    }
    registerVoice(app,access,options.repository.voice,chat?.transport??options.transport,chat?.approveAddress??options.approveAddress,voiceTimeout,Boolean(chat),Boolean(qwen),options.repository.bill);
    registerImage(app,access,options.repository.image,chat?.transport??options.transport,chat?.approveAddress??options.approveAddress,imageTimeout,options.repository.bill);
    registerLocation(app,access,options.repository.location);
    registerBrowserToolBridge(app,access,bridge);
    registerPrivateChat(app,access,options.repository,accountId?chat?.transport:options.transport,headers,timeouts,bridge,
      memory,syntheticCalendarPilot,agentLimits,Boolean(syntheticToolSecurity),syntheticSchedulePilot,syntheticGardenPilot,
      musicListRole,forumPilot,phonePilot,syntheticNoteRead,reader,taskPilot,agents,chat?.transport,
      ownerRegister?authority?.repo.conversations:undefined,sense,
      hasAccount?req=>accountActive(req)&&authority.repo.timeAware():undefined,amber,accountActive,plugins,
      authority?.repo.conversations,accountId?authority?.repo:undefined,!syntheticLegacyTurns,
      !accountId&&!accountActive&&!authority&&!businessProfiles&&!proxy);
  },serverFactory(handler){
    return createServer((req,res)=>{
      if(proxy&&!proxy.accept(req)){res.writeHead(403).end();return;}
      const route=req.url?.split('?')[0];
      if((authority&&(route==='/'||route==='/ai/sqlite-page.js'||(accountId&&route?.startsWith('/ai/amber'))||route==='/storage/legacy-store.js'||route==='/storage/snapshot.js'||route==='/book-engine/foliate.mjs'||route==='/voice-runtime/speech-segmenter.mjs'))||(businessProfiles&&route?.startsWith('/api/v1/business/'))||route?.startsWith('/api/v1/b2/')||route?.startsWith('/model-settings/')||route==='/snow-phone'||route==='/nellie'||route==='/ai/core-client.js'||route==='/snow-phone.webmanifest'||phoneAssets.has(route??'')||phoneScripts.has(route??'')||fontAssets.has(route??'')||phoneIcons.has(route??'')){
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

// Rendered from the previous canvas icons so authenticated clients can fetch fixed PNG resources.
const phoneIcons=new Map<string,Buffer>([
  ['/snow-phone-icon-180.png',Buffer.from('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','base64')],
  ['/snow-phone-icon-192.png',Buffer.from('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','base64')],
  ['/snow-phone-icon-512.png',Buffer.from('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gEAMAgSAGBBZAgEEEPBdgP7tEyAA2DczKkYAAQQQQKBgAQJAwYQsgAACCPguQP82ChAAbJwaNSOAAAIIIFCgAAGgQEAORwABBHwXoH87BQgAds6NqhFAAAEEEChIgABQEB8HI4AAAr4L0L+tAgQAWydH3QgggAACCBQgQAAoAI9DEUAAAd8F6N9eAQKAvbOjcgQQQAABBCILEAAi03EgAggg4LsA/dssQACweXrUjgACCCCAQEQBAkBEOA5DAAEEfBegf7sFCAB2z4/qEUAAAQQQiCRAAIjExkEIIICA7wL0b7sAAcD2CVI/AggggAACEQQIABHQOAQBBBDwXYD+7RcgANg/QzpAAAEEEEAgbwECQN5kHIAAAgj4LkD/LggQAFyYIj0ggAACCCCQpwABIE8wbo4AAgj4LkD/bggQANyYI10ggAACCCCQlwABIC8ubowAAgj4LkD/rggQAFyZJH0ggAACCCCQhwABIA8sbooAAgj4LkD/7ggQANyZJZ0ggAACCCCQswABIGcqbogAAgj4LkD/LgkQAFyaJr0ggAACCCCQowABIEcoboYAAgj4LkD/bgkQANyaJ90ggAACCCCQkwABICcmboQAAgj4LkD/rgkQAFybKP0ggAACCCCQgwABIAckboIAAgj4LkD/7gkQANybKR0hgAACCCCwXwECwH6JuAECCCDguwD9uyhAAHBxqvSEAAIIIIDAfgQIAPsB4tsIIICA7wL076YAAcDNudIVAggggAACFQoQACrk4ZsIIICA7wL076oAAcDVydIXAggggAACFQgQACrA4VsIIICA7wL0764AAcDd2dIZAggggAAC5QoQAMql4RsIIICA7wL077IAAcDl6dIbAggggAAC5QgQAMqB4csIIICA7wL077YAAcDt+dIdAggggAACZQoQAMpk4YsIIICA7wL077oAAcD1CdMfAggggAACZQgQAMpA4UsIIICA7wL0774AAcD9GdMhAggggAAC+wgQAPYh4QsIIICA7wL074MAAcCHKdMjAggggAACewkQAPYC4Z8IIICA7wL074cAAcCPOdMlAggggAACvxAgAPyCg38ggAACvgvQvy8CBABfJk2fCCCAAAIIlBIgAJTC4FMEEEDAdwH690eAAODPrOkUAQQQQACBnwQIAD9R8AkCCCDguwD9+yRAAPBp2vSKAAIIIIDAjwIEgB8h+AsBBBDwXYD+/RIgAPg1b7pFAAEEEEAgFCAAhAz8gQACCPguQP++CRAAfJs4/SKAAAIIIPC9AAHgewT+iwACCPguQP/+CRAA/Js5HSOAAAIIICAEAH4IEEAAAe8FAPBRgADg49TpGQEEEEDAewECgPc/AgAggIDvAvTvpwABwM+50zUCCCCAgOcCBADPfwBoHwEEfBegf18FCAC+Tp6+EUAAAQS8FiAAeD1+mkcAAd8F6N9fAQKAv7OncwQQQAABjwUIAB4Pn9YRQMB3Afr3WYAA4PP06R0BBBBAwFsBAoC3o6dxBBDwXYD+/Rb4fwAAAP//fhIQWwAAAAZJREFUAwBwlpumicNavAAAAABJRU5ErkJggg==','base64')],
]);
