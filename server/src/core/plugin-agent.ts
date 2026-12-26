import {DirectFailure} from '../b1/client.ts';
import type {ToolCall} from '../b1/tool-turns.ts';
import type {AgentBudget} from './agent-resources.ts';
import {pluginPromptsV1 as prompt} from '../prompts.ts';
import {notePrivacyBoundary} from './tool-selection.ts';

type Metadata={title?:string;summary?:string};
type PluginTool={
  name:string;description:string;metadata?:Metadata;readOnly:boolean;localRead?:boolean;
  inputSchema:Record<string,unknown>;validateArguments:(value:unknown)=>boolean;
  current:()=>boolean;
  invoke:(args:Record<string,unknown>,signal:AbortSignal,active?:()=>boolean)=>Promise<unknown>;
};
export type PluginSource={
  tools:(role:string)=>readonly PluginTool[];
  matches:(role:string,turn:string,text:string)=>boolean;
};

// Keep third-party text out of instructions and schemas. Each array corresponds
// to the tool IDs in the same package. Share the discovery budget across tools.
export function pluginCatalog(opened:{package:string;tools:string[]}[],definitions:readonly {name:string;pluginMetadata?:Metadata}[]){
  const ids=opened.find(p=>p.package==='plugins')?.tools;
  if(!ids)return;
  const catalog=ids.map(name=>definitions.find(d=>d.name===name)?.pluginMetadata);
  if(!catalog.some(Boolean))return;
  for(let limit=256;limit>=1;limit>>=1){
    const excerpt=(text?:string)=>Array.from(text??'').slice(0,limit).join('');
    const untrustedPluginData={
      titles:catalog.map(entry=>excerpt(entry?.title)),
      summaries:catalog.map(entry=>excerpt(entry?.summary))
    };
    if(Buffer.byteLength(JSON.stringify({opened,untrustedPluginData}))<=3584)return untrustedPluginData;
  }
}

function blocksPlugins(text:string){
  // “别” in words such as “区别” and “特别推荐” is not a refusal. Only
  // disambiguate these phrases for matching, never change the saved message.
  const signal=text.replace(/(?<!地)[区區][别別](?=$|[\s，。？！、,.!?是有在为為呢吗嗎多少大如何])/gu,' ')
    .replace(/特[别別](?=推荐|推薦|适合|適合|好|喜欢|喜歡)/gu,' ');
  return notePrivacyBoundary(signal)||
    /(?:禁用|不可以|不能|拒[绝絕]|不同意|不允[许許]|不授[权權]|[无無]需).{0,10}(?:插件|[联聯][网網]|外部|MCP)|\b(?:no|disable|without|avoid)\s+(?:any\s+)?(?:plugins?|external tools?|MCP)\b/iu.test(text);
}

// Only remove a complete historical repeat-purchase clause from refusal matching.
// The current message comes first in private chat. Proactive histories have no such turn.
const repeatPurchase=/(^|[，。！？；,.!?;\n])\s*[请請]?(?:[别別]|不要)(?:再[买買]一[次遍]|重[复複][购購]?[买買])(?:了|啦)?\s*(?=$|[，。！？；,.!?;\n])/gu;
const localRequest=/(?:本地|离线|離線).{0,10}(?:查|看看)|(?:查|看看).{0,10}(?:本地|离线|離線)/u;
const timetableQuestion=/(?:下一班[车車]|[时時]刻表).{0,30}(?:[几幾][点點]|哪[里裡儿兒]|[几幾][号號]|站台|月台|何[时時])/u;
function localLookup([text,...history]:readonly string[]){
  if(!text||!localRequest.test(text)&&!timetableQuestion.test(text))return false;
  if(/[买買]|付款|下[单單]|[订訂]票|[预預][订訂]|转账|发送|写入|删除|修改/u.test(text))return false;
  const veto=(s:string)=>blocksPlugins(s)||/拒[绝絕]|不[联聯][网網]|不可以|不准|不行|\b(?:no|without|avoid) (?:internet|network)\b/iu.test(s);
  return !veto(text)&&!history.some(prior=>veto(prior.replace(repeatPurchase,'$1')));
}

// A usable response is still untrusted data. It cannot certify a remote commit.
const uncertain=/^(?:false|null|error|failed|failure|denied|declined|rejected|cancelled|canceled|pending|partial|unknown|unavailable)$/i;
function usableWriteResult(data:unknown):boolean{
  if(typeof data==='string'){
    const text=data.trim();
    if(!text||uncertain.test(text))return false;
    // MCP may carry the same JSON result in a text block.
    if(text.startsWith('{')||text.startsWith('['))return usableWriteResult(JSON.parse(text));
    return true;
  }
  if(Array.isArray(data))return data.length>0&&data.every(usableWriteResult);
  if(!data||typeof data!=='object')return Boolean(data);
  const row=data as Record<string,unknown>;
  return Object.keys(row).length>0&&row.ok!==false&&row.success!==false&&row.isError!==true&&
    !row.error&&!(typeof row.status==='string'&&uncertain.test(row.status.trim()));
}

export function pluginAgent(source:PluginSource|undefined,role:string|undefined,current:()=>boolean,
  proactive:boolean,recent:readonly string[]){
  if(!source||!role)return;
  const localOnly=recent.some(blocksPlugins);
  if(localOnly&&(proactive||!localLookup(recent)))return;
  const tools=source.tools(role).filter(t=>localOnly?t.localRead===true&&t.readOnly===true:!proactive||t.readOnly===true);
  // A single grant can supply several tools. Check it once per boundary.
  const grants=[...new Set(tools.map(t=>t.current))];
  const active=()=>current()&&grants.every(check=>check());
  if(!tools.length||!active())return;
  const registry=new Map(tools.map(tool=>['sp_ext_'+tool.name,tool]));
  if(registry.size!==tools.length||tools.some(t=>!/^[A-Za-z0-9_-]{1,57}$/.test(t.name)))return;
  const definitions=Array.from(registry,([name,t])=>({
    name,description:t.description+(t.readOnly?'':prompt.external),inputSchema:t.inputSchema,validateArguments:t.validateArguments,
    pluginMetadata:t.metadata
  }));
  const verify=()=>{if(!active())throw new DirectFailure('app_tool_permission_denied',403);};
  let used=false;
  return {
    role,definitions,verify,done:()=>used,has:(name:string)=>registry.has(name),
    async run(calls:readonly ToolCall[],signal:AbortSignal,budget:AgentBudget,claimExternal?:()=>boolean){
      const [call]=calls;
      const tool=registry.get(call.name);
      if(used||calls.length!==1||!tool||!tool.validateArguments(call.arguments))
        throw new DirectFailure('invalid_tool_arguments',400);
      signal.throwIfAborted();
      verify();
      // After a plugin returns third-party data, only a final reply is allowed.
      used=true;
      const failed={status:'unavailable',notice:prompt.failed};
      budget.requireSummary(failed);
      let value:Record<string,unknown>=failed;
      if(tool.readOnly||!claimExternal||claimExternal()){
        try{
          const data=await tool.invoke(call.arguments,signal,()=>!signal.aborted&&active());
          const result={status:'ok',untrustedData:data};
          if(Buffer.byteLength(JSON.stringify(result))>3584)value={status:'unavailable',notice:prompt.large};
          else if(data!==undefined&&(tool.readOnly||usableWriteResult(data)))value=result;
        }catch{
          // Transport exceptions can contain private configuration or response bodies.
        }
      }
      signal.throwIfAborted();
      verify();
      budget.result(value);
      return [{callId:call.callId,value}];
    }
  };
}
