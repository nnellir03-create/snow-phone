type Head={generation:string;sequence:number;digest:string};
export type Ticket={head:Head;seal:string;state:string;scope:string;drained:boolean};
export function verifyClean(t:Ticket,actual:Head|undefined,seal:string){
  if(!actual||t.scope!=='test'||t.state!=='CLEAN'||t.drained!==true||t.seal!==seal||
    actual.generation!==t.head.generation||actual.sequence!==t.head.sequence||actual.digest!==t.head.digest)
    throw Error('Unverified offline handover');
}
type Pulse={epoch:string;serial:number;revision:number;state:string;pages:number;role:string;stamp:number};
export class Activity {
  private epoch:string;
  private serial=0;
  private revision=0;
  private until=0;
  private active?:AbortController;
  private floor=0;
  private last=-1;
  constructor(epoch:string){this.epoch=epoch}
  revoke(){
    this.floor=Math.max(this.floor,this.revision);
    this.active?.abort();
    this.active=undefined;
  }
  update(p:Pulse,now:number){
    if(now>=this.until)this.revoke();
    if(!Number.isSafeInteger(now)||!Number.isSafeInteger(p.stamp)||p.stamp<this.last||
       p.stamp>now||now-p.stamp>=6000||p.epoch!==this.epoch||p.role!=='a'||
       !Number.isSafeInteger(p.serial)||p.serial<=this.serial||
       !Number.isSafeInteger(p.revision)||p.revision<this.revision){
      this.revoke();return;
    }
    this.serial=p.serial;this.last=p.stamp;
    if(p.revision!==this.revision)this.revoke();
    this.revision=p.revision;
    if(p.state!=='offline'||p.pages!==0||this.revision<=this.floor){this.revoke();return}
    this.until=p.stamp+6000;
    this.active??=new AbortController();
  }
  grant(role:string,now:number){
    if(!Number.isSafeInteger(now)||now>=this.until||now<this.last)this.revoke();
    if(role==='a'&&this.active)return {id:this.epoch+'-'+this.revision,signal:this.active.signal};
  }
}
