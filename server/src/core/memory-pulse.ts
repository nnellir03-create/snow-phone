import {randomUUID} from 'node:crypto';

// The gateway owns the clock driver. A waiting device must not occupy a
// business host, an archive lock, a model slot or a device-key context.
export class MemoryPulse {
  private waiting=new Map<string,Set<()=>void>>();
  private offers=new Map<string,{id:string;spaces:Set<string>}>();
  private running=new Set<string>();
  private timer?:NodeJS.Timeout;
  private closed=false;
  start(owners:()=>string[],scan:(id:string)=>Promise<Set<string>|undefined>,warn:()=>void){
    const tick=()=>{
      if(this.closed)return;
      try{
        const current=new Set(owners());
        for(const id of this.offers.keys())if(!current.has(id))this.offers.delete(id);
        for(const id of current){
          if(this.running.has(id))continue;
          this.running.add(id);
          this.offers.delete(id);
          void scan(id).then(spaces=>{
            if(this.closed||!spaces?.size)return;
            this.offers.set(id,{id:randomUUID(),spaces});
            for(const notify of this.waiting.get(id)??[])notify();
          }).catch(warn).finally(()=>this.running.delete(id));
        }
      }catch{warn()}
    };
    this.timer=setInterval(tick,60000).unref();
  }
  async wait(owner:string,signal:AbortSignal){
    if(!this.closed&&!signal.aborted&&!this.offers.has(owner))await new Promise<void>(resolve=>{
      const waiting=this.waiting.get(owner)??new Set<()=>void>();
      this.waiting.set(owner,waiting);
      const finish=()=>{
        signal.removeEventListener('abort',finish);
        waiting.delete(finish);
        if(!waiting.size)this.waiting.delete(owner);
        resolve();
      };
      waiting.add(finish);
      signal.addEventListener('abort',finish,{once:true});
    });
    return !signal.aborted&&!this.closed?this.offers.get(owner)?.id:undefined;
  }
  take(owner:string,id:string){
    const offer=this.offers.get(owner);
    if(!offer||offer.id!==id||this.closed)return;
    this.offers.delete(owner);
    return offer.spaces;
  }
  clear(owner:string){this.offers.delete(owner)}
  close(){
    this.closed=true;
    clearInterval(this.timer);
    this.offers.clear();
    for(const list of this.waiting.values())for(const finish of list)finish();
  }
}
