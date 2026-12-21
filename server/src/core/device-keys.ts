import {AsyncLocalStorage} from 'node:async_hooks';
import {z} from 'zod';
import {fail} from '../contracts.ts';

const entries=z.array(z.strictObject({
  id:z.uuid(),base:z.string().max(512),protocol:z.string().max(50),
  key:z.string().min(1).max(4096).regex(/^[\x21-\x7e]+$/)
})).max(8);
export class DeviceKeys{
  private context=new AsyncLocalStorage<z.infer<typeof entries>>();
  async run<T>(input:unknown,action:()=>Promise<T>){
    const list=entries.parse(input);
    try{return await this.context.run(list,action)}
    finally{list.length=0}
  }
  key(id:string,base:string,protocol:string){
    return this.context.getStore()?.find(v=>v.id===id&&v.base===base&&v.protocol===protocol)?.key??fail(422,'new_key_required');
  }
}
