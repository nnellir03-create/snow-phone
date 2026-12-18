import {authorizedBodies} from '../dist/upstream.js';
import {archiveAccess} from '../dist/core/archive-browser.js';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {createHash,randomUUID} from 'node:crypto';
import test from 'node:test';

export function registerArchiveTests({fixture,fixtureSeed,bridge,events,receipt,providerResults}){
  const role='synthetic-f3-write';
  const note={id:'selected',title:'Shared',updatedAt:17,body:'  PRIVATE_ORIGINAL\n🌱 '};
  const digest=createHash('sha256').update(JSON.stringify([note.id,note.updatedAt,note.title,note.body])).digest('hex');
  for(const action of ['calendar','append']){
    const calendar=action==='calendar';
    const name=calendar?'create_calendar_event':'append_shared_note';
    const permission=calendar?'calendar.create':'notes.append';
    const label=calendar?'F304F05':'F304F06';
    for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
      const modes=['ok',...(protocol==='openai-compatible'?['model-revoke','deny','revoke','cancel','conflict','lost','forged','extra','ungranted','before-revoke',
        ...(calendar?['invalid','offset']:['changed','unshared'])]:[])];
      for(const mode of modes)test(label+' '+protocol+' '+mode,async t=>{
        const browser=await chromium.launch();
        t.after(()=>browser.close());
        const ctx=await browser.newContext({timezoneId:'Asia/Hong_Kong'});
        const page=await ctx.newPage();
        const seed=structuredClone(fixtureSeed);
        seed.roles[0].id=role;
        seed.notes=[{...note,id:'other'},note];
        seed.events=[];
        const target=calendar?{kind:action,role,utcOffsetMinutes:480}:
          {kind:action,role,id:mode==='unshared'?'absent':note.id,updatedAt:17,digest};
        const args=calendar?{title:'新年',date:mode==='invalid'?'2035-02-29':'2035-01-01',time:'00:00',utcOffsetMinutes:mode==='offset'?0:480}:{text:'  追加一段🌱 '};
        if(mode==='extra')args.role='b';
        let revoked=false;
        const confirmations=[],audit=[];
        const read=(_role,_binding,_signal,turn)=>page.evaluate(archiveAccess,{target,turn});
        const {address,body,reference,request,outbound,json}=await fixture(t,protocol,{
          onResponse(response){if(mode==='model-revoke')authorizedBodies.set(response,{protocolDone(){},check(){if(revoked)throw Error('Revoked');}});},
          production:true,role,permission:mode==='ungranted'?(calendar?'calendar.read':'notes.read'):permission,
          localWrite:{action,target,read},batches:mode==='lost'?[[{name,args}],[{name,args}]]:[[{name,args}]],strict:{audit:r=>audit.push(r),version:()=>'1',confirm:async c=>{
            confirmations.push(c);
            if(mode==='before-revoke')await request('/app-tools/permissions/revoke',{reference,permission});
            return {approved:mode!=='deny',id:c.id,digest:c.digest};
          }}
        });
        await ctx.route('**/*',route=>{
          const url=new URL(route.request().url());
          if(url.origin!==address)return route.abort();
          if(url.pathname==='/storage/legacy-store.js')return route.fulfill({path:fileURLToPath(new URL('../../storage/legacy-store.js',import.meta.url)),contentType:'text/javascript'});
          return route.fulfill({contentType:'text/html',body:'<script src="/storage/legacy-store.js"></script>'});
        });
        await page.goto(address+'/archive-test');
        await page.evaluate(data=>localStorage.setItem('xiaoshouji-demo-v1',JSON.stringify(data)),seed);
        const stored=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('xiaoshouji-demo-v1')));
        const permit=async command=>{
          const {connectionId,operationId,turnId,attemptId,toolCallId,permissionRevision,toolName,confirmation}=command;
          if(mode==='model-revoke')revoked=true;
          const res=await request(bridge+'/permit',{reference,connectionId,operationId,turnId,attemptId,toolCallId,permissionRevision,
            toolName,confirmation,args:command.arguments,digest:command.writeDigest});
          return res.status===200;
        };
        await ctx.exposeFunction('archivePermit',permit);
        if(mode==='changed')await page.evaluate(()=>{
          const key='xiaoshouji-demo-v1',data=JSON.parse(localStorage.getItem(key));
          data.notes[1].body+='changed';
          localStorage.setItem(key,JSON.stringify(data));
        });
        const before=await stored();
        const response=await request('/private-chat',body);
        if(mode==='ungranted'){
          assert.equal(response.status,403);
          assert.equal(outbound.length,0);
          assert.deepEqual(await stored(),before);
          return;
        }
        const flow=events(response);
        assert.equal((await flow.next()).value.event,'start');
        const event=(await flow.next()).value;
        if(['deny','before-revoke','extra','offset','invalid','changed','unshared'].includes(mode)){
          assert.equal(event.event,'error',JSON.stringify(event));
          assert.equal(outbound.length,1);
          assert.deepEqual(await stored(),before);
          assert.equal(confirmations.length,['deny','before-revoke'].includes(mode)?1:0);
          await flow.return();
          return;
        }
        assert.equal(event.event,'tool_request',JSON.stringify(event));
        const command=event.data,turn=command.turnId,r=receipt(event);
        assert.equal(confirmations.length,1);
        assert.equal(confirmations[0].role,role);
        assert.deepEqual(confirmations[0].args,args);
        assert.deepEqual(confirmations[0].confirmation,command.confirmation);
        assert.equal(calendar?command.confirmation.eventId:command.confirmation.noteId,calendar?turn:note.id);
        const run=p=>p.evaluate(archiveAccess,{target,turn,command});
        const peer=await ctx.newPage();
        await peer.goto(address+'/archive-test');
        if(mode==='revoke')await request('/app-tools/permissions/revoke',{reference,permission});
        if(mode==='cancel')await request(bridge+'/cancel',{connectionId:body.toolConnectionId});
        if(mode==='conflict')await peer.evaluate(calendar=>{
          const key='xiaoshouji-demo-v1',data=JSON.parse(localStorage.getItem(key));
          if(calendar)data.events.push({id:'another'});else data.notes[1].body+='changed';
          localStorage.setItem(key,JSON.stringify(data));
        },calendar);
        if(['model-revoke','revoke','cancel','conflict'].includes(mode)){
          const latest=await stored();
          await assert.rejects(run(page));
          assert.deepEqual(await stored(),latest);
          await request(bridge+'/cancel',{connectionId:body.toolConnectionId});
          await flow.return();
          assert.equal(outbound.length,1);
          return;
        }
        if(mode==='forged'){
          assert.ok(await permit(command));
          r.result.value=calendar?{status:'ok',eventId:turn}:{status:'ok',noteId:note.id,updatedAt:command.confirmation.next};
          assert.equal((await request(bridge+'/results',r)).status,409);
          assert.deepEqual(await stored(),before);
          assert.equal(outbound.length,1);
          await request(bridge+'/cancel',{connectionId:body.toolConnectionId});
          await flow.return();
          return;
        }
        const writes=await Promise.allSettled([run(page),run(peer)]);
        assert.equal(writes.filter(w=>w.status==='fulfilled').length,1,JSON.stringify(writes.map(w=>String(w.reason))));
        r.result.value=writes.find(w=>w.status==='fulfilled').value;
        const after=await stored();
        assert.deepEqual(after.archiveTurns[role],[turn]);
        assert.deepEqual(after.notes[0],before.notes[0]);
        if(calendar)assert.deepEqual(after.events,[{id:turn,role,title:args.title,date:args.date,time:args.time,note:'',repeat:'never'}]);
        else assert.deepEqual(after.notes[1],{...note,body:note.body+'\n'+args.text,updatedAt:r.result.value.updatedAt});
        if(mode==='lost'){
          await request(bridge+'/cancel',{connectionId:body.toolConnectionId});
          await flow.return();
          const {connectionId}=await json(bridge+'/connections',reference);
          const retry=events(await request('/private-chat',{...body,attemptId:randomUUID(),toolConnectionId:connectionId}));
          assert.equal((await retry.next()).value.event,'start');
          const end=(await retry.next()).value;
          assert.equal(end.event,'error');
          await retry.return();
          await assert.rejects(run(peer));
        }else{
          assert.equal((await request(bridge+'/results',r)).status,200);
          assert.equal((await flow.next()).value.event,'done');
          assert.deepEqual(providerResults(protocol,outbound[1]),[['id-0-0',r.result.value]]);
          assert.ok([409,410].includes((await request(bridge+'/results',r)).status));
          await flow.return();
        }
        assert.equal(outbound.length,2);
        assert.equal(confirmations.length,1);
        assert.deepEqual(await stored(),after);
        assert.doesNotMatch(JSON.stringify([audit,outbound]),/PRIVATE_ORIGINAL/);
      });
    }
  }
}
