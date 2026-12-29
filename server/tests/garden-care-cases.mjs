// Only the isolated synthetic browser protocol still submits historical slot receipts.
// Its peer is installed in the test context, never in the phone bundle.
function installReceiptPeer(){
  const hash=key=>{let n=2166136261;for(const c of key)n=Math.imul(n^c.charCodeAt(0),16777619);return n>>>0;};
  const day=at=>new Date(at+480*60000).toISOString().slice(0,10);
  const tasks=['water','sun','dust','prune'];
  const daily=at=>tasks.filter((_,i)=>i!==hash(day(at))%4).map(task=>({task,goal:1+hash(day(at)+task)%2}));
  const start=p=>p.careEpoch+p.slot*10800000;
  Object.assign(globalThis,{
    gardenDailyTasks:daily,gardenStart:start,gardenNeed:p=>tasks[hash(p.started+'/'+p.slot)%3],
    growGarden(g,at){
      const p=g.active,age=at-start(p);
      if(age>=600000&&new Date(start(p)+600000).getHours()>=9&&
        !g.careHistory.some(r=>r.who==='char'&&day(r.at)===day(at)))p.done='char';
      if(age>=1200000&&!p.missedLoss){p.health--;p.missedLoss=1;}
    },
    tendGarden(g,who,task,at,text){
      const p=g.active,row={who,task,at};
      g.careHistory.push(row);
      (p.careLog??=[]).push(row);
      const completed=g.careHistory.filter(r=>r.task===task&&day(r.at)===day(at)).length;
      p.care=Math.min(8,p.care+1+Number(daily(at).find(r=>r.task===task)?.goal===completed));
      p.health=Math.min(100,p.health+5);
      p.done=who;p.note={task,at,...(text&&{text})};
      (g.cared??={})[task]=true;
      (p.careSlots??={})[task]=p.slot;
    }
  });
}
import {gardenAccess} from '../dist/core/garden-browser.js';
import {mock} from './sdk-provider.mjs';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import test from 'node:test';

export function registerCareTests({fixture,fixtureSeed,bridge,events,receipt}){
  const role='synthetic-f3-write',name='tend_shared_plant',permission='garden.care';
  for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
    const modes=['plain','message','generate',...(protocol==='openai-compatible'?
      ['overdue','paid','latehealth','expiredslot','autocare','reuse','deny','other','wrong','changed','later','done','wilted','ripe','unaccepted','grant','disabled','limit','token','failed','cancel','revoke','lost','unknown','bonus','previous','child-cancel','child-revoke','child-timeout','model-limit']:[])];
    for(const mode of modes)test('F304F07 '+protocol+' '+mode,async t=>{
      const browser=await chromium.launch();
      t.after(()=>browser.close());
      const ctx=await browser.newContext({timezoneId:'Asia/Hong_Kong'});
      const page=await ctx.newPage();
      let at=Date.now()-60000;
      if(['overdue','paid','latehealth','autocare'].includes(mode))at-=20*60000;
      if(mode==='expiredslot')at-=180*60000;
      if(mode==='autocare')await ctx.addInitScript(()=>{Date.prototype.getHours=()=>12;});
      if(mode==='bonus'){
        const random=key=>{let value=2166136261;for(const ch of key)value=Math.imul(value^ch.charCodeAt(0),16777619);return value>>>0;};
        const omitted=random(new Date(Date.now()+480*60000).toISOString().slice(0,10))%4;
        for(let i=0;i<100&&random(at+'/0')%3===omitted;i++)at--;
      }
      const pin={role,acceptedAt:11,species:'rose',started:at,careEpoch:at,slot:0,utcOffsetMinutes:480,
        language:'zh',persona:{name:'Synthetic',personality:'Speak softly.'}};
      const reports=[],decisions=[],http=[],receipts=new WeakMap();
      const read=(_role,_binding,_signal,turn)=>page.evaluate(gardenAccess,{role,turn});
      const pending=Promise.withResolvers();
      const generate=mode.startsWith('child-')||['model-limit','generate','limit','token','failed','unknown','disabled','reuse'].includes(mode);
      const args={...(generate&&{generateNote:true}),...(['message','reuse'].includes(mode)&&{message:'  记得来看我🌱 '})};
      let rounds=0;
      const provider=createServer(async(req,res)=>{
        let raw='';
        for await(const part of req)raw+=part;
        const input=JSON.parse(raw);
        http.push(input);
        const child=JSON.stringify(input).includes('Write a note about the supplied garden record.');
        if(child&&mode.startsWith('child-')){pending.resolve();return;}
        if(child&&mode==='failed'){res.writeHead(502);res.end('{}');return;}
        const first=!child&&(mode==='lost'||rounds++===0);
        res.writeHead(200,{'content-type':child?'application/json':'text/event-stream'});
        const output=mock(protocol,!child,first,mode==='unknown',{name,id:'garden-call',args,
          text:child?'独立留言':JSON.stringify({reply:'完成'})});
        res.end(child&&mode==='token'?output.replace('"total_tokens":10','"total_tokens":250000').replace('"prompt_tokens":7','"prompt_tokens":249997'):output);
      }).listen(0,'127.0.0.1');
      await once(provider,'listening');
      t.after(()=>{provider.closeAllConnections();provider.close();});
      const host=await fixture(t,protocol,{role,production:true,batches:[],permission:mode==='grant'?'garden.read':permission,
        limits:mode==='child-timeout'?{stepMs:350}:mode==='model-limit'?{modelCalls:2}:undefined,
        localWrite:{action:'care',garden:pin,read,...(mode!=='disabled'&&{generation:{nestedCalls:mode==='limit'?0:1,receipts,report:row=>reports.push(row)}})},
        strict:{version:()=>'1',confirm:async c=>{decisions.push(c);return {approved:mode!=='deny',id:c.id,digest:c.digest};}},
        respond:async(body,signal)=>{
          const r=await fetch('http://127.0.0.1:'+provider.address().port,{method:'POST',body:JSON.stringify(body),signal,redirect:'error'});
          if(mode!=='unknown')receipts.set(r,{currency:'TST',micros:5});
          return r;
        }});
      const {address,body,reference,request,json}=host;
      await ctx.addInitScript(installReceiptPeer);
      await ctx.route('**/*',async route=>{
        const url=new URL(route.request().url());
        if(url.origin!==address||route.request().method()!=='GET')return route.abort();
        if(['/storage/legacy-store.js','/storage/snapshot.js'].includes(url.pathname))
          return route.fulfill({path:fileURLToPath(new URL('../..'+url.pathname,import.meta.url)),contentType:'text/javascript'});
        return route.continue();
      });
      await ctx.exposeFunction('archivePermit',async command=>{
        const {connectionId,operationId,turnId,attemptId,toolCallId,permissionRevision,toolName,confirmation,generated}=command;
        const res=await request(bridge+'/permit',{reference,connectionId,operationId,turnId,attemptId,toolCallId,permissionRevision,
          toolName,confirmation,generated,args:command.arguments,digest:command.writeDigest});
        return res.status===200;
      });
      const seed=structuredClone(fixtureSeed);
      seed.roles[0].id=role;
      seed.couples={};
      await ctx.addInitScript(data=>{if(!localStorage.getItem('xiaoshouji-demo-v1'))localStorage.setItem('xiaoshouji-demo-v1',JSON.stringify(data));},seed);
      await page.goto(address+'/snow-phone');
      const peer=await ctx.newPage();
      await peer.goto(address+'/snow-phone');
      const stored=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('xiaoshouji-demo-v1')));
      const initial=await page.evaluate(({pin,mode})=>{
        const key='xiaoshouji-demo-v1',data=JSON.parse(localStorage.getItem(key)),now=Date.now();
        const plant={started:pin.started,species:pin.species,slot:0,careEpoch:pin.careEpoch,health:mode==='wilted'?19:80,
          done:mode==='done'?'user':'',care:mode==='ripe'?8:1};
        if(mode==='previous')plant.note={task:'water',at:now-100000,requestedAt:now-90000,text:'Previous'};
        const tasks=globalThis.gardenDailyTasks(now);
        const need=globalThis.gardenNeed(plant);
        const daily=tasks.find(r=>r.task===need);
        const history=daily?Array.from({length:mode==='bonus'?daily.goal-1:daily.goal},()=>({who:'user',task:need,at:now-1000})):[];
        if(['overdue','paid','latehealth'].includes(mode))history.push({who:'char',task:need,at:pin.started});
        if(mode==='paid')plant.missedLoss=1;
        if(mode==='overdue')plant.health=20;
        data.couples[pin.role]={acceptedAt:mode==='unaccepted'?0:11,garden:{active:plant,careHistory:history}};
        data.couples.b={acceptedAt:12,garden:{active:{...plant}}};
        if(mode==='other')delete data.couples[pin.role];
        localStorage.setItem(key,JSON.stringify(data));
        return {need,bonus:Boolean(daily)&&mode==='bonus'};
      },{pin,mode});
      if(mode==='bonus')assert.equal(initial.bonus,true);
      args.task=mode==='wrong'?(initial.need==='sun'?'water':'sun'):initial.need;
      const before=await stored();
      // Exercise the real reader before the bridge turns page exceptions into a generic transport error.
      if(mode==='plain')assert.equal((await page.evaluate(gardenAccess,{role,turn:body.turnId})).started,pin.started);
      const response=await request('/private-chat',body);
      if(mode==='grant'){assert.equal(response.status,403);assert.equal(http.length,0);return;}
      const flow=events(response);
      assert.equal((await flow.next()).value.event,'start');
      if(mode.startsWith('child-')){
        await Promise.race([pending.promise, new Promise((_,reject)=>setTimeout(()=>reject(Error('No child request')),3000).unref())]);
        if(mode==='child-revoke')await request('/app-tools/permissions/revoke',{reference,permission});
        if(mode==='child-cancel')await request(bridge+'/cancel',{connectionId:body.toolConnectionId});
      }
      const event=(await flow.next()).value;
      if(mode.startsWith('child-')||['model-limit','deny','other','wrong','overdue','expiredslot','autocare','done','wilted','ripe','unaccepted','disabled','limit','token','failed'].includes(mode)){
        assert.equal(event.event,'error',JSON.stringify(event));
        assert.equal(http.length,mode.startsWith('child-')||['token','failed'].includes(mode)?2:1);
        if(mode==='model-limit')assert.equal(event.data.code,'agent_model_limit');
        if(mode==='token')assert.equal(event.data.code,'agent_token_limit');
        if(mode==='limit')assert.equal(event.data.code,'agent_nested_limit');
        assert.deepEqual(await stored(),before);
        await flow.return();
        return;
      }
      assert.equal(event.event,'tool_request',JSON.stringify(event));
      const command=event.data,turn=command.turnId;
      const run=p=>p.evaluate(gardenAccess,{role,command,turn});
      assert.equal(decisions.length,1);
      assert.deepEqual(decisions[0].confirmation,command.confirmation);
      if(['changed','later','revoke','cancel'].includes(mode)){
        if(mode==='revoke')await request('/app-tools/permissions/revoke',{reference,permission});
        else if(mode==='cancel')await request(bridge+'/cancel',{connectionId:body.toolConnectionId});
        else await peer.evaluate(({role,mode})=>{
          const key='xiaoshouji-demo-v1',data=JSON.parse(localStorage.getItem(key));
          data.couples[role].garden.active[mode==='later'?'slot':'started']++;
          localStorage.setItem(key,JSON.stringify(data));
        },{role,mode});
        const latest=await stored();
        await assert.rejects(run(page));
        assert.deepEqual(await stored(),latest);
        await request(bridge+'/cancel',{connectionId:body.toolConnectionId});
        await flow.return();
        return;
      }
      const writes=await Promise.allSettled([run(page),run(peer)]);
      assert.equal(writes.filter(r=>r.status==='fulfilled').length,1,JSON.stringify(writes.map(r=>String(r.reason))));
      const r=receipt(event);
      r.result.value=writes.find(row=>row.status==='fulfilled').value;
      const saved=await stored(),garden=saved.couples[role].garden,plant=garden.active;
      assert.deepEqual(saved.couples.b,before.couples.b);
      assert.equal(plant.done,'char');
      assert.equal(plant.care,initial.bonus?3:2);
      assert.equal(plant.health,mode==='latehealth'?84:85);
      if(['paid','latehealth'].includes(mode))assert.equal(plant.missedLoss,1);
      assert.equal(plant.careLog.length,1);
      assert.deepEqual(garden.careHistory,[...before.couples[role].garden.careHistory,...plant.careLog]);
      assert.equal(plant.note.text,args.message??(generate?'独立留言':undefined));
      if(mode==='lost'){
        await request(bridge+'/cancel',{connectionId:body.toolConnectionId});
        await flow.return();
        const {connectionId}=await json(bridge+'/connections',reference);
        const retry=events(await request('/private-chat',{...body,attemptId:randomUUID(),toolConnectionId:connectionId}));
        assert.equal((await retry.next()).value.event,'start');
        assert.equal((await retry.next()).value.event,'error');
        await retry.return();
        assert.equal(decisions.length,1);
        await assert.rejects(run(peer));
        assert.deepEqual(await stored(),saved);
        return;
      }
      assert.equal((await request(bridge+'/results',r)).status,200);
      assert.equal((await flow.next()).value.event,'done');
      await flow.return();
      const count=generate&&!args.message?1:0;
      assert.equal(http.length,2+count);
      assert.equal(reports.length,1);
      assert.equal(reports[0].primary.length,2);
      assert.equal(reports[0].nested.length,count);
      assert.equal(reports[0].effect,'verified');
      if(count){
        assert.equal(reports[0].nested[0].kind,'garden');
        assert.match(JSON.stringify(http[1]),/Speak softly/);
        assert.equal(reports[0].nested[0].usageKnown,mode!=='unknown');
      }
      if(mode==='unknown')assert.equal(reports[0].total,null);
      else assert.equal(reports[0].total.micros,5*(2+count));
      assert.doesNotMatch(JSON.stringify(reports),/独立留言|记得来看我|Speak softly/);
    });
  }
}
