import {DatabaseSync} from 'node:sqlite';
import {createPublicKey,randomUUID,verify} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {uptime} from 'node:os';
import {wakeSeal} from '../business/wake-budget.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import type {Transport} from '../upstream.ts';
import {Activity,verifyClean,type Ticket} from './test-gates.ts';

const clock=()=>Math.floor(uptime()*1000);
const deny=():never=>{throw Error('Isolated TEST unavailable')};
export async function openTestHost(repo:ProfileRepository,config:ConfigRepository){
  const env=process.env;
  if(env.SP_F2_TEST!=='synthetic-v1'||env.SP_SCOPE!=='test'||env.SP_PRIVATE_MODE||env.SNOW_PHONE_BUSINESS_ROOT!=='/state/business'||
    readdirSync('/sys/class/net').join()!=='lo'||repo.conversations.hasImportedHistory())deny();
  const key=createPublicKey(readFileSync('/run/r3/pub'));
  const epoch=env.SP_F2_EPOCH!;
  if(!epoch||!env.SP_F2_PROOF||key.asymmetricKeyType!=='ed25519')deny();
  function unpack(body:string){
    const {data,sig}=JSON.parse(body);
    if(!verify(null,Buffer.from(data),key,Buffer.from(sig,'base64')))deny();
    const packet=JSON.parse(data);
    if(packet.epoch!==epoch)deny();
    return packet;
  }
  const rpc=async(path:string,payload:object,signal?:AbortSignal)=>{
    const nonce=randomUUID();
    const response=await fetch('http://127.0.0.1:19761/'+path,{method:'POST',redirect:'error',
      body:JSON.stringify({...payload,epoch,nonce,proof:env.SP_F2_PROOF}),
      signal:AbortSignal.any([AbortSignal.timeout(4000),...signal?[signal]:[]])});
    if(!response.ok)deny();
    const packet=unpack(await response.text());
    if(packet.nonce!==nonce)deny();
    return packet;
  };
  const ticket=await rpc('claim',{}) as Ticket&{zone:string;fixture:string;image:string;volume:string};
  if(ticket.fixture!=='r3-a-b'||ticket.volume!==env.SP_F2_VOLUME||ticket.image!==env.SP_F2_IMAGE||
    !/^sha256:[a-f0-9]{64}$/.test(ticket.image)||!ticket.volume)deny();
  const head=repo.watermark()??deny();
  const db=new DatabaseSync('/state/business/'+head.generation+'/snow-phone-business.sqlite3',{readOnly:true});
  verifyClean(ticket,head,wakeSeal(db));
  const model=config.snapshot();
  if(model.model!=='mock'||new URL(model.base).href!=='https://wake.example/'||
      model.protocol!=='openai-compatible'||model.key!=='mock-only')deny();
  const gate=new Activity(epoch);
  let previous='';
  function permit(role:string){
    try{
      const raw=readFileSync('/run/r3/pulse','utf8');
      if(raw!==previous){gate.update(unpack(raw),clock());previous=raw}
    }catch{gate.revoke()}
    return gate.grant(role,clock());
  }
  const timer=setInterval(()=>permit('a'),200).unref();
  const grant=(role:string)=>permit(role)?.id;
  const transport:Transport=async(url,req)=>{
    if(url.href!=='https://wake.example/chat/completions'||req.method!=='POST'||!req.body||req.body.length>65536)deny();
    const body=JSON.parse(Buffer.from(req.body!).toString());
    if(body.model!=='mock'||body.stream)deny();
    const input=body.messages.at(-1).content;
    const kind=input.includes('"trigger":"idle"')?'wake':input.includes('character’s schedule')?'schedule':
      input.includes('character’s diary')?'diary':input.startsWith('{"messages":')?'memory':deny();
    const current=permit('a')??deny();
    const sql=kind==='wake'?"SELECT token FROM wake_runs WHERE state='sent' AND role='a'":
      kind==='memory'?"SELECT id token FROM memory_jobs WHERE role_id='a' AND mode='auto' AND state IN ('pending','failed')":
      "SELECT token FROM daily_runs WHERE state='sent' AND role='a' AND kind=?";
    const rows=db.prepare(sql).all(...(kind==='diary'||kind==='schedule'?[kind]:[]));
    if(rows.length!==1||!rows[0].token)deny();
    if(kind==='memory'&&JSON.parse(input).messages.some((m:{id:string})=>m.id!=='r3-source'))deny();
    const reply=await rpc('model',{kind,token:rows[0].token,grant:current.id,bytes:req.body!.length},
      AbortSignal.any([current.signal,req.signal]));
    if(current.signal.aborted||permit('a')?.id!==current.id)deny();
    return Response.json({choices:[{message:{content:reply.content}}]});
  };
  const shared={zone:ticket.zone,drained:true,verifiedHead:ticket.head};
  return {stop:()=>{clearInterval(timer);gate.revoke();db.close()},options:{transport,
    wake:{...shared,grant,now:Date.now,desktop:()=>grant('a')?'a':undefined,
      protection:{enabled:true,tariff:'mock-v1' as const,seal:ticket.seal}},
    daily:{...shared,permission:grant,modes:{schedule:'server' as const,diary:'server' as const}}}};
}
