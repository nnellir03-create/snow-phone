import Hjson from 'hjson';
import {endpoint,evaluate,scalar,scriptFunctions,type Connector,type ProgramPlan} from './plugin-package-plan.ts';
import {invalid,limit,readZip,unsupported,utf8} from './plugin-package-zip.ts';

type Data=Record<string,unknown>;
type Plan=ProgramPlan|{type:'template';template:string}|{type:'http';url:string;method:'POST'|'GET'};
export type PackageTool={name:string;description:string;inputSchema:Data;plan:Plan};
export type ParsedPackage={kind:'toolpkg'|'zip';name:string;description:string;version:string;tools:PackageTool[];warnings:string[]};

function object(value:unknown):value is Data{
  return value!==null&&typeof value==='object'&&!Array.isArray(value);
}
function record(value:unknown):Data{return object(value)?value:invalid();}
function list(value:unknown):unknown[]{return Array.isArray(value)?value:invalid();}
function text(value:unknown,max=256){
  if(typeof value!=='string'||!value.trim())invalid();
  if(value.length>max)limit();
  return value.trim();
}
function localized(raw:unknown,model=false){
  if(typeof raw==='string')return raw.trim();
  if(!object(raw))return '';
  const order=model?['en','en-US','en-GB','default']:['zh','zh-CN','zh-Hans','default','en','en-US',...Object.keys(raw)];
  for(const key of order)if(typeof raw[key]==='string'&&raw[key].trim())return raw[key].trim();
  return '';
}
function description(raw:unknown,fallback:string){
  return (localized(raw,true)||localized(raw)||fallback).slice(0,512);
}
function identifier(raw:unknown){
  const id=text(raw,64);
  if(!/^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(id)||['__proto__','prototype','constructor'].includes(id))invalid();
  return id;
}
function parseDocument(source:string,hjson:boolean){
  if(source.length>262144)limit();
  let parsed:unknown;
  try{parsed=JSON.parse(source);}
  catch{if(!hjson)invalid();parsed=Hjson.parse(source,{legacyRoot:false});}
  let nodes=0;
  function verify(v:unknown,depth:number){
    if(depth>24||++nodes>8192)limit();
    if(v!==null&&typeof v==='object'){
      if(!Array.isArray(v)&&![Object.prototype,null].includes(Object.getPrototypeOf(v)))invalid();
      for(const [k,item] of Object.entries(v)){
        if(['__proto__','prototype','constructor'].includes(k))invalid();
        verify(item,depth+1);
      }
    }
  }
  verify(parsed,0);
  return record(parsed);
}
function schema(tool:Data):Data{
  if(tool.inputSchema!==undefined)return record(tool.inputSchema);
  const properties:Data=Object.create(null),required:string[]=[];
  for(const item of list(tool.parameters??[])){
    const parameter=record(item),key=identifier(parameter.name);
    if(Object.hasOwn(properties,key))invalid();
    const type=text(parameter.type??'string').toLowerCase();
    const normalized=({int:'integer',long:'integer',float:'number',double:'number',bool:'boolean'} as Record<string,string>)[type]??type;
    if(!['string','number','integer','boolean','object','array'].includes(normalized))unsupported();
    properties[key]={type:normalized,description:description(parameter.description,'Value for '+key+'.'),
      ...(parameter.enum!==undefined?{enum:list(parameter.enum)}:{}),
      ...(normalized==='array'?{items:record(parameter.items??{type:'string'})}:{})};
    if(parameter.required===true)required.push(key);
  }
  return {type:'object',properties,required,additionalProperties:false};
}
const placeholder=/\{\{\s*([A-Za-z_][A-Za-z0-9_-]*)\s*\}\}/g;
function declaration(spec:Data,inputSchema:Data):Plan{
  if(spec.template!==undefined){
    if(spec.endpoint!==undefined||spec.method!==undefined)invalid();
    const template=text(spec.template,8192);
    for(const [,key] of template.matchAll(placeholder)){
      if(!Object.hasOwn(record(inputSchema.properties),identifier(key)))invalid();
    }
    return {type:'template',template};
  }
  if(spec.endpoint===undefined)unsupported();
  const method=text(spec.method??'POST').toUpperCase();
  if(!['POST','GET'].includes(method)||spec.headers||spec.body)unsupported();
  return {type:'http',url:endpoint(text(spec.endpoint,4096)).href,method:method==='POST'?'POST':'GET'};
}

function manifest(entries:Map<string,Buffer>){
  // Accept one enclosing project folder, including archives produced by GitHub.
  const candidates=[...entries.keys()].filter(name=>/^(?:[^/]+\/)?(?:manifest\.h?json|plugin\.json)$/i.test(name));
  const roots=candidates.filter(name=>!name.includes('/'));
  const choices=roots.length?roots:candidates;
  if(choices.length!==1)invalid();
  const name=choices[0];
  return {manifest:parseDocument(utf8(entries.get(name)!),/\.hjson$/i.test(name)),prefix:name.slice(0,name.lastIndexOf('/')+1)};
}
function decode(bytes:Buffer):ParsedPackage{
  if(bytes.length>8*1024*1024)limit();
  const entries=bytes[0]===0x50&&bytes[1]===0x4b?readZip(bytes):undefined;
  const {manifest:m,prefix}=entries?manifest(entries):{manifest:parseDocument(utf8(bytes),false),prefix:''};
  const operit=m.toolpkg_id!==undefined||m.subpackages!==undefined;
  const name=text(localized(m.display_name)||localized(m.name)||m.toolpkg_id,128);
  const tools:PackageTool[]=[],warnings:string[]=[];
  let count=0;
  function add(raw:unknown,namespace?:string,compile?:(name:string)=>ProgramPlan){
    if(++count>32)limit();
    const tool=record(raw),source=identifier(tool.name);
    let name=source;
    if(namespace&&tools.some(t=>t.name===name))name=identifier(namespace+'_'+source);
    if(tools.some(t=>t.name===name))invalid();
    const inputSchema=schema(tool);
    const plan=compile?compile(source):declaration(tool,inputSchema);
    tools.push({name,description:description(tool.description,'Run the '+name+' plugin tool.'),inputSchema,plan});
  }
  if(operit){
    if(!entries||m.schema_version!==undefined&&String(m.schema_version)!=='1')unsupported();
    if(m.main||m.ui_modules||m.wasm_modules)warnings.push('仅使用兼容的子包工具，不加载主脚本、界面、钩子或 WASM。');
    const seen=new Set<string>();
    let total=0;
    for(const raw of list(m.subpackages)){
      const sub=record(raw),id=identifier(sub.id),path=text(sub.entry);
      if(seen.has(id))invalid();
      seen.add(id);
      const script=entries.get(prefix+path);
      if(!script||!path.endsWith('.js'))invalid();
      if(script.length>524288||(total+=script.length)>2*1024*1024||seen.size>32)limit();
      const source=utf8(script),metadata=/\/\*\s*METADATA\b([\s\S]*?)\*\//.exec(source);
      if(!metadata){warnings.push(id+' 缺少工具说明，已跳过。');continue;}
      const meta=parseDocument(metadata[1],true);
      if(meta.states||meta.env)warnings.push(id+' 未加载动态状态或环境变量。');
      let functions;
      try{functions=scriptFunctions(source);}
      catch{warnings.push(id+' 的脚本格式暂不支持。');continue;}
      for(const tool of list(meta.tools??[])){
        try{add(tool,id,functions);}
        catch(error){
          if(error instanceof Error&&error.message==='plugin_limit')limit();
          const label=object(tool)&&typeof tool.name==='string'?tool.name.slice(0,64):'未知工具';
          warnings.push(id+' / '+label+' 依赖不支持的语法或能力，已跳过。');
        }
      }
    }
  }else{
    for(const tool of list(m.tools))add(tool);
  }
  if(!tools.length)unsupported();
  return {kind:operit?'toolpkg':'zip',name,description:localized(m.description).slice(0,1024),
    version:text(m.version??'1.0.0',64),tools,warnings};
}
export function parsePackage(bytes:Buffer):ParsedPackage{
  try{return decode(bytes);}
  catch(error){
    if(error instanceof Error&&['plugin_limit','plugin_unsupported'].includes(error.message))throw error;
    return invalid();
  }
}
export function packageOrigins({plan}:PackageTool):string[]{
  if(plan.type==='http')return [endpoint(plan.url).origin];
  return plan.type==='expression'&&plan.origin?[plan.origin]:[];
}
export async function invokePackage({plan}:PackageTool,args:Data,request:Connector):Promise<unknown>{
  switch(plan.type){
    case 'template':{
      let remaining=65536;
      return plan.template.replace(placeholder,(_,key)=>{
        if(!Object.hasOwn(args,key))return '';
        const data=String(scalar(args[key]));
        if((remaining-=data.length)<0)limit();
        return data;
      });
    }
    case 'expression':return evaluate(plan,args,request);
    case 'http':{
      const url=endpoint(plan.url);
      if(plan.method==='POST')return request(url.href,'POST',args);
      for(const [key,value] of Object.entries(args))url.searchParams.append(key,typeof value==='object'?JSON.stringify(value):String(scalar(value)));
      return request(endpoint(url.href).href,'GET');
    }
    default:return unsupported();
  }
}
