import {pluginPromptsV1} from '../prompts.ts';
import {randomUUID} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {fail,ServiceError} from '../contracts.ts';
import type {LocalAccess} from '../security.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import {parsePackage,invokePackage,packageOrigins,type PackageTool} from './plugin-package.ts';
import {PluginNetwork,publicUrl,digest,type RemoteTool} from './plugin-network.ts';
import {pluginSchema} from './plugin-input.ts';
import type {PluginSource} from './plugin-agent.ts';

const limit=8*1024*1024;
const command=z.union([
  z.strictObject({action:z.literal('list')}),
  z.strictObject({action:z.literal('preview'),url:z.string().trim().min(1).max(2048)}),
  z.strictObject({action:z.literal('preview'),filename:z.string().min(1).max(255).regex(/\.(zip|toolpkg)$/i),
    base64:z.string().min(1).max(Math.ceil(limit/3)*4)}),
  z.strictObject({action:z.literal('install'),ticket:z.uuid()}),
  z.strictObject({action:z.literal('enable'),id:z.uuid(),enabled:z.boolean()}),
  z.strictObject({action:z.literal('grant'),id:z.uuid(),role:z.string().min(1).max(128),allowed:z.boolean()}),
  z.strictObject({action:z.literal('remove'),id:z.uuid()})
]);
type Command=z.infer<typeof command>;
type Tool=PackageTool|RemoteTool;
type Manifest={name:string;description:string;version:string;kind:'mcp'|'zip'|'toolpkg'|'online';
  source:string;origins:string[];warnings:string[];tools:Tool[]};
type Entry={id:string;enabled:number;payload:string};
type Draft={id:string;fingerprint:string;manifest:Manifest;expires:number;session:string};
const size=(value:unknown)=>Buffer.byteLength(JSON.stringify(value));
const deny=()=>fail(403,'plugin_denied');
const over=()=>fail(413,'plugin_limit');

function describe(id:string,manifest:Manifest,enabled:boolean,roles:string[]){
  return {...manifest,id,enabled,roles,tools:manifest.tools.map(({name,description})=>({name,description}))};
}
function fit(manifest:Manifest){
  const names=new Set<string>(),origins=new Set<string>();
  if(manifest.kind==='mcp')origins.add(publicUrl(manifest.source).origin);
  manifest.tools=manifest.tools.filter(tool=>{
    if(names.has(tool.name))return fail(422,'plugin_invalid');
    names.add(tool.name);
    try{
      pluginSchema(tool.inputSchema);
      if('plan' in tool)for(const origin of packageOrigins(tool))origins.add(publicUrl(origin).origin);
      return true;
    }catch{
      manifest.warnings.push('Unsupported tool: '+tool.name);
      return false;
    }
  });
  manifest.origins=[...origins];
  if(!manifest.tools.length)fail(422,'plugin_unsupported');
  if(manifest.tools.length>32||size(manifest)>512*1024||size(manifest.tools.map(t=>pluginSchema(t.inputSchema).inputSchema))>32768)over();
  return manifest;
}

export class PluginService implements PluginSource{
  private readonly db:DatabaseSync;
  private readonly network:PluginNetwork;
  private readonly drafts=new Map<string,Draft>();
  private previews=0;
  constructor(private repo:ProfileRepository,link:ConstructorParameters<typeof PluginNetwork>[0],
    private readonly completed?:(role:string,name:string)=>void){
    this.db=repo.enablePlugins();
    this.network=new PluginNetwork(link);
  }
  register(app:FastifyInstance,access:LocalAccess,active:(req:FastifyRequest)=>boolean){
    app.post('/api/v1/business/plugins',{bodyLimit:Math.ceil(limit/3)*4+4096,onRequest:async req=>{
      access.authorize(req);
      if(!active(req))fail(401,'session_required');
    }},async(req,reply)=>{
      const owner=access.authorizedSession(req);
      const live=()=>!reply.raw.destroyed&&Date.now()<owner.expiresAt&&active(req);
      return this.manage(req.body,owner.id,live);
    });
  }
  private enabled(){
    return !!this.db.prepare("SELECT 1 FROM app_records WHERE domain='remaining-app' AND id='settings' AND deleted=0 AND json_type(payload,'$.behavior4')='true'").get();
  }
  private list(){
    const roles=this.db.prepare('SELECT role FROM role_plugin_grants WHERE plugin=? ORDER BY role');
    const rows=this.db.prepare('SELECT id,enabled,payload FROM account_plugins ORDER BY rowid').all() as Entry[];
    return {globalEnabled:this.enabled(),plugins:rows.map(row=>describe(row.id,JSON.parse(row.payload),!!row.enabled,
      roles.all(row.id).map(g=>String(g.role))))};
  }
  private async inspect(input:Extract<Command,{action:'preview'}>,live:()=>boolean){
    const signal=AbortSignal.timeout(18000);
    let bytes:Buffer,source:string;
    if('url' in input){
      const url=publicUrl(input.url);
      source=url.href;
      if(!/\.(json|zip|toolpkg)$/i.test(url.pathname)){
        const remote=await this.network.mcp(url,signal,live);
        return {fingerprint:digest(source),manifest:fit({kind:'mcp',source,name:remote.name,version:remote.version,
          description:remote.description,tools:remote.tools,warnings:[],origins:[]})};
      }
      bytes=await this.network.download(url,signal,live);
    }else{
      source=input.filename;
      bytes=Buffer.from(input.base64,'base64');
      if(bytes.length>limit)over();
      if(!bytes.length||bytes.toString('base64')!==input.base64||bytes.readUInt16LE()!==0x4b50)fail(422,'plugin_invalid');
    }
    const parsed=parsePackage(bytes);
    return {fingerprint:digest(bytes),manifest:fit({...parsed,source,kind:'url' in input?'online':parsed.kind,origins:[]})};
  }
  async manage(body:unknown,session:string,live:()=>boolean){
    if(!live())return deny();
    const parsed=command.safeParse(body);
    if(!parsed.success)return fail(400,'plugin_invalid');
    const input=parsed.data;
    if(input.action==='list')return this.list();
    for(const [id,draft] of this.drafts)if(draft.expires<=Date.now())this.drafts.delete(id);
    if(input.action==='preview'){
      if(this.previews>=2)return over();
      this.previews++;
      try{
        const {fingerprint,manifest}=await this.inspect(input,live);
        if(!live())return deny();
        if(this.db.prepare('SELECT 1 FROM account_plugins WHERE fingerprint=?').get(fingerprint))fail(409,'plugin_duplicate');
        const id=randomUUID(),ticket=randomUUID();
        if(this.drafts.size>=8)this.drafts.delete(this.drafts.keys().next().value!);
        this.drafts.set(ticket,{id,session,manifest,fingerprint,expires:Date.now()+300000});
        return {ticket,plugin:describe(id,manifest,true,[])};
      }catch(error){
        if(error instanceof ServiceError&&error.code.startsWith('plugin_'))throw error;
        const code=error instanceof Error?error.message:'';
        if(code==='plugin_limit')return over();
        if(code==='plugin_network')return fail(502,code);
        return fail(422,code==='plugin_unsupported'?code:'plugin_invalid');
      }finally{this.previews--;}
    }
    return this.repo.transaction(()=>{
      if(input.action==='install'){
        const draft=this.drafts.get(input.ticket);
        if(!draft||draft.session!==session)return fail(409,'plugin_expired');
        this.drafts.delete(input.ticket);
        if(Number(this.db.prepare('SELECT COUNT(*) n FROM account_plugins').get()?.n)>=16)return over();
        const inserted=this.db.prepare('INSERT OR IGNORE INTO account_plugins(id,fingerprint,enabled,payload) VALUES(?,?,1,?)')
          .run(draft.id,draft.fingerprint,JSON.stringify(draft.manifest));
        if(!inserted.changes)return fail(409,'plugin_duplicate');
      }else{
        const row=this.db.prepare('SELECT id,enabled,payload FROM account_plugins WHERE id=?').get(input.id);
        if(!row)return fail(404,'plugin_missing');
        if(input.action==='grant'){
          if(input.allowed){
            if(!row.enabled||!this.enabled())return fail(409,'plugin_global_disabled');
            if(!this.repo.get('char',input.role))return fail(404,'plugin_missing');
            this.db.prepare('INSERT OR IGNORE INTO role_plugin_grants VALUES(?,?,?)').run(input.role,input.id,randomUUID());
            const all=this.tools(input.role);
            if(all.length>32||size(all.map(t=>t.inputSchema))>32768)return over();
          }else this.db.prepare('DELETE FROM role_plugin_grants WHERE role=? AND plugin=?').run(input.role,input.id);
        }else{
          if(input.action==='remove'||!input.enabled)this.db.prepare('DELETE FROM role_plugin_grants WHERE plugin=?').run(input.id);
          if(input.action==='remove')this.db.prepare('DELETE FROM account_plugins WHERE id=?').run(input.id);
          else this.db.prepare('UPDATE account_plugins SET enabled=? WHERE id=?').run(Number(input.enabled),input.id);
        }
      }
      return this.list();
    });
  }
  matches(role:string,turn:string,text:string){
    return !!this.db.prepare("SELECT 1 FROM messages WHERE role_id=? AND turn_id=? AND author='user' AND deleted=0 AND source_ordinal IS NULL "+
      "AND replaced_by_attempt IS NULL AND NOT COALESCE(json_extract(payload,'$.revoked'),0) AND json_extract(payload,'$.text')=?").get(role,turn,text);
  }
  tools(role:string):ReturnType<PluginSource['tools']>{
    if(!this.enabled()||!this.repo.get('char',role))return [];
    const rows=this.db.prepare('SELECT p.id,p.payload,g.nonce FROM account_plugins p JOIN role_plugin_grants g ON g.plugin=p.id WHERE g.role=? AND p.enabled=1 ORDER BY p.id').all(role);
    return rows.flatMap(row=>{
      const plugin=JSON.parse(String(row.payload)) as Manifest;
      const current=()=>{
        try{
          this.repo.assertActive();
          return this.enabled()&&!!this.repo.get('char',role)&&!!this.db.prepare(
            'SELECT 1 FROM role_plugin_grants g JOIN account_plugins p ON p.id=g.plugin WHERE g.role=? AND g.plugin=? AND g.nonce=? AND p.enabled=1')
            .get(role,row.id,row.nonce);
        }catch{return false;}
      };
      return plugin.tools.map(tool=>{
        const {inputSchema,validateArguments}=pluginSchema(tool.inputSchema);
        const origins='plan' in tool?packageOrigins(tool):plugin.origins;
        const name=tool.name.replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,40)+'_'+digest(JSON.stringify([row.id,tool.name])).slice(0,16);
        return {name,description:pluginPromptsV1.tool,
          metadata:{title:plugin.name+' / '+tool.name,summary:tool.description},
          inputSchema,validateArguments,current,readOnly:origins.length===0,
          localRead:'plan' in tool&&plugin.kind!=='mcp'&&origins.length===0&&
            (tool.plan.type==='template'||tool.plan.type==='expression'),
          invoke:async(args:Record<string,unknown>,outer:AbortSignal,active:()=>boolean=()=>true)=>{
            const signal=AbortSignal.any([outer,AbortSignal.timeout(12000)]);
            const live=()=>!signal.aborted&&current()&&active();
            if(!live()||!validateArguments(args))return deny();
            const value='plan' in tool?await invokePackage(tool,args,(url,method,body)=>
              this.network.request(origins,url,method,body,signal,live)):
              await (await this.network.mcp(publicUrl(plugin.source),signal,live)).call(tool,args);
            if(!live())return deny();
            if(value===undefined||size(value)>65536)return over();
            try{this.completed?.(role,plugin.name+' / '+tool.name);}catch{/* A notification cannot change the tool outcome. */}
            return value;
          }};
      });
    });
  }
}
