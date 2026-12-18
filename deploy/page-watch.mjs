// Inject only after an authenticated document admission. No roles or client timestamps.
export function watchPage(id,request){
 let closed=false,busy=false,seq=0;
 const send=(type)=>request('/page-activity',{method:'POST',keepalive:true,body:{id,type,seq:++seq},autoConnect:false});
 const timer=setInterval(async()=>{
   if(closed||busy)return;
   busy=true;
   try{await send('beat')}catch{closed=true;clearInterval(timer)}finally{busy=false}
 },1000);
 addEventListener('pagehide',e=>{
   if(closed)return;
   if(e.persisted){closed=true;clearInterval(timer);return;}
   closed=true;clearInterval(timer);
   if(!busy)void send('close').catch(()=>{});
 });
}
