import {createHash} from 'node:crypto';

export const protocols=['openai-compatible','gemini-native','anthropic-native'] as const;
export type Protocol=typeof protocols[number];

export type RoundUsage={
  trigger:'correction'|'initial'|'discovery'|'tools';offered:number;selected:string[];packages:number;receipts:number;
  connectedMs?:number;sentMs?:number;headersMs?:number;status?:number;modelMs?:number;toolMs?:number;
};

export const estimateText = (content: string) => Buffer.byteLength(content, 'utf8') + 12;
export const embeddingProvider=(id:string,base:string)=>
  createHash('sha256').update(JSON.stringify([id,new URL('embeddings',base).href])).digest('hex');
