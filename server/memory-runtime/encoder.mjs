// Offline CPU inference only. Run as a separate process so a native loader error cannot take down Fastify.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {Tokenizer} from '@huggingface/tokenizers';

function checked(folder,file,digest){
  const data=readFileSync(join(folder,file));
  if(createHash('sha256').update(data).digest('hex')!==digest)throw Error('Local encoder file mismatch');
  return data;
}

export async function loadEncoder(folder){
  process.env.ORT_DISABLE_TELEMETRY='1';
  const {InferenceSession,Tensor}=await import('onnxruntime-node');
  const config=checked(folder,'tokenizer_config.json','a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b');
  const vocab=checked(folder,'tokenizer.json','0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39');
  const tokenizer=new Tokenizer(JSON.parse(vocab.toString()),JSON.parse(config.toString()));
  const model=checked(folder,'model_qint8_avx512_vnni.onnx','dd476dd0c2514e9b9be83aeb3853fac0763e0bdf4a71645407587d77c48a2d88');
  // Leave a core for chat and the account server on a two-core installation.
  const session=await InferenceSession.create(model,{executionProviders:['cpu'],interOpNumThreads:1,intraOpNumThreads:1,
    logSeverityLevel:3,enableCpuMemArena:false});
  async function encode(inputs){
    if(!inputs.length||inputs.length>16)throw Error('Invalid local batch size');
    const pieces=inputs.map(text=>{
      const {ids}=tokenizer.encode(text);
      if(!ids.length)throw Error('No input');
      return ids.length<=512?ids:[...ids.slice(0,511),ids.at(-1)];
    });
    const width=Math.max(...pieces.map(row=>row.length));
    const shape=[pieces.length,width];
    const ids=new BigInt64Array(width*pieces.length).fill(1n),mask=new BigInt64Array(ids.length);
    for(const [i,row] of pieces.entries()){
      for(const [j,value] of row.entries()){
        ids[i*width+j]=BigInt(value);
        mask[i*width+j]=1n;
      }
    }
    const feeds={input_ids:new Tensor('int64',ids,shape),attention_mask:new Tensor('int64',mask,shape)};
    if(session.inputNames.includes('token_type_ids'))feeds.token_type_ids=new Tensor('int64',new BigInt64Array(ids.length),shape);
    const result=await session.run(feeds);
    try{
      const tensor=result.last_hidden_state;
      if(!tensor||tensor.dims.join(',')!==[...shape,384].join(','))throw Error('Unexpected model shape');
      const data=tensor.data;
      // Mean pooling excludes padding. Normalizing the sum cancels the length factor.
      return pieces.map((row,i)=>{
        const vector=new Float32Array(384);
        for(let j=0;j<row.length;j++){
          const start=(i*width+j)*384;
          for(let k=0;k<384;k++)vector[k]+=data[start+k];
        }
        const norm=Math.hypot(...vector);
        if(!Number.isFinite(norm)||!norm)throw Error('Invalid local embedding');
        return vector.map(x=>x/norm);
      });
    }finally{
      for(const tensor of Object.values(result))tensor.dispose();
    }
  }
  return {encode,close:()=>session.release()};
}

if(process.send&&process.argv[2]==='--isolated-encoder'){
  const encoder=await loadEncoder(process.argv[3]);
  process.on('message',async ({id,inputs})=>{
    try{process.send({id,vectors:await encoder.encode(inputs)});}
    catch{process.send({id});}
  });
  process.on('disconnect',()=>process.exit(0));
  process.send({ready:true});
}
