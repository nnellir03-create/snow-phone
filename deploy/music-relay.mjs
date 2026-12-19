import {createServer,connect} from 'node:net';
import {lookup} from 'node:dns/promises';
import {pin} from '/app/deploy/private-control.mjs';
const allowed=new Set(['music.163.com',...[7,8,9,10,11,12,13,14,15,16,701,702,703,704,705,706,707,708,801,802,803,804,805,806,807,808,901,902,903,904,905,906,907,908].map(i=>'m'+i+'.music.126.net')]);
const check=x=>{if(!x)throw Error('denied')};
// Read only the first TLS record and require exactly one approved DNS name.
// Application data remains encrypted end-to-end.
function name(b){
 const limit=b.readUInt16BE(3)+5;
 check(b[0]===22&&b[1]===3&&limit<=16389&&b[5]===1&&b.readUIntBE(6,3)+9===limit);
 let i=43,host;
 function vector(n=2){
  const size=b.readUIntBE(i,n);i+=n;
  const start=i;i+=size;check(i<=limit);return b.subarray(start,i);
 }
 vector(1);vector();vector(1);
 check(i+2+b.readUInt16BE(i)===limit);i+=2;
 while(i<limit){
  const type=b.readUInt16BE(i);i+=2;const v=vector();
  if(type!==0)continue;
  check(!host&&v.length===2+v.readUInt16BE(0)&&v[2]===0&&v.length===5+v.readUInt16BE(3));
  host=v.subarray(5).toString('latin1');
 }
 check(allowed.has(host));return host;
}
const server=createServer(c=>{
 let b=Buffer.alloc(0);
 c.on('error',()=>c.destroy());c.setTimeout(30000,()=>c.destroy());
 async function read(data){
  try{
   check(b.length+data.length<=81920);b=Buffer.concat([b,data]);
   if(b.length<5)return;
   const length=5+b.readUInt16BE(3);check(length<=16389);
   if(b.length<length)return;
   c.pause();c.off('data',read);
   const host=name(b);
   const answers=await lookup(host,{family:4,all:true});
   check(answers.length>0&&answers.length<=64);
   for(const x of answers)pin(x.address);
   if(c.destroyed)return;
   const peer=connect(443,answers[0].address);
   peer.setTimeout(30000,()=>peer.destroy());
   peer.on('error',()=>c.destroy());peer.on('close',()=>c.destroy());c.on('close',()=>peer.destroy());
   peer.write(b);b=null;
   c.pipe(peer).pipe(c);
  }catch{c.destroy()}
 }
 c.on('data',read);
});
server.maxConnections=10;
server.listen(443,'172.29.91.2');
