import type {ConfigRepository} from '../b2/repository.ts';
import {EndpointPolicy,readBody,type Transport} from '../upstream.ts';
import {hash} from './ob.ts';
import type {Encoder} from './encoder.ts';

export const embeddingProvider=(id:string,base:string)=>hash(JSON.stringify([id,new URL('embeddings',base).href]));
export const embeddingTimeoutMs=15000;

export type EmbeddingSettings={model:string;dimensions:number;provider:string;independent?:boolean;space?:string};

// Bind consent to the approved configuration and destination, never to a mutable default.
export class CloudEmbeddings {
  constructor(private configs:ConfigRepository,private transport:Transport){}
  revision(){return this.configs.read?.().revision}
  private source(independent=false,space=''){
    const profile=independent?this.configs.embeddingProfile(space):undefined;
    if(independent&&!profile)throw Error('Embedding unavailable');
    const c=profile?{...profile,key:this.configs.embeddingKey(space,profile.base,profile.id),revision:this.configs.read().revision}:this.configs.snapshot(undefined,'memory-organize');
    if(c.protocol!=='openai-compatible'||!c.key||!this.configs.isApproved(c.base))throw Error('Embedding unavailable');
    const url=new URL('embeddings',new EndpointPolicy().base(c.base));
    return {id:c.id,base:c.base,url,key:c.key,provider:embeddingProvider(c.id,c.base),revision:c.revision};
  }
  available(independent=false,space=''){
    try{
      if(independent){
        const row=this.configs.embeddingProfile(space);
        if(!row||!this.configs.isApproved(row.base))return null;
        const url=new URL('embeddings',new EndpointPolicy().base(row.base));
        return {...row,host:url.host,provider:embeddingProvider(row.id,row.base)};
      }
      if(!this.configs.device){
        const {id,base,url,provider}=this.source();
        return {id,base,provider,host:url.host};
      }
      const state=this.configs.read();
      const id=Object.hasOwn(state.memoryModels??{},'organize')?state.memoryModels?.organize:state.activeId;
      const config=state.configs.find(c=>c.id===id);
      if(!config||config.protocol!=='openai-compatible'||!this.configs.isApproved(config.base))return null;
      const url=new URL('embeddings',new EndpointPolicy().base(config.base));
      const provider=embeddingProvider(config.id,config.base);
      return {id:config.id,base:config.base,provider,host:url.host};
    }catch{return null}
  }
  encoder(config:EmbeddingSettings,allowed:()=>boolean,role?:string):Encoder{
    const {model,dimensions,provider}=config;
    return {version:'cloud:'+hash(JSON.stringify([provider,model,dimensions])),dimensions,
      encode:async(inputs,signal,_background,verify)=>{
        const initial=this.source(config.independent,config.space);
        const valid=()=>{
          try{
            verify?.();
            const current=this.source(config.independent,config.space);
            return !signal.aborted&&allowed()&&initial.provider===provider&&current.provider===provider&&
              current.revision===initial.revision&&current.key===initial.key;
          }catch{return false}
        };
        const body=Buffer.from(JSON.stringify({model,input:inputs,encoding_format:'float'}));
        if(!valid()||body.length>512000)throw Error('Embedding request invalid');
        const deadline=AbortSignal.any([signal,AbortSignal.timeout(embeddingTimeoutMs)]);
        const meter=this.configs.bill?.task('memory-embedding',{model,key:initial.key,protocol:'openai-compatible'},
          {role,source:'memory'}).round();
        // BillRound records once. Guard every transport dispatch, including a retry.
        const guarded:Transport=(url,input)=>this.transport(url,{...input,beforeSend:()=>
          !deadline.aborted&&valid()&&(input.beforeSend?.()??true)});
        const send=meter?.wrap(guarded)??guarded;
        try{
          const response=await send(initial.url,{method:'POST',signal:deadline,beforeSend:valid,
            headers:{authorization:'Bearer '+initial.key,'content-type':'application/json'},body});
          if(!response.ok){await response.body?.cancel();throw Error('Embedding request failed')}
          const payload=JSON.parse((await readBody(response,4*1024*1024,deadline)).toString());
          meter?.observe(payload.usage);
          const data=payload.data;
          if(!valid()||!Array.isArray(data)||data.length!==inputs.length)throw Error('Invalid embedding batch');
          const result=data.sort((a,b)=>a.index-b.index).map(({index,embedding},i)=>{
            if(index!==i||!Array.isArray(embedding)||embedding.length!==dimensions||!embedding.every(Number.isFinite))
              throw Error('Invalid embedding');
            const norm=Math.hypot(...embedding);
            if(!Number.isFinite(norm)||!norm)throw Error('Invalid embedding norm');
            return Float32Array.from(embedding,x=>x/norm);
          });
          meter?.finish(true);
          return result;
        }catch(error){
          meter?.finish(false);
          throw error;
        }
      }};
  }
}
