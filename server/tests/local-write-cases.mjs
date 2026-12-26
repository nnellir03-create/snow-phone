import {probePhone} from '../../tests/phone-fixture.cjs';
import {authorizedBodies} from '../dist/upstream.js';
import {registerGeneration} from './app-tool-usage-cases.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
const role='synthetic-f3-write';
const tracks=['First','Second','Third'].map((title,i)=>({id:'track-'+i,title,artist:'PRIVATE_ARTIST'}));
import {TrialPlayer,playback} from '../dist/core/local-write.js';
import {sensitive} from '../dist/core/sensitive-write.js';
const forum=action=>sensitive(action)?action!=='gift':['like','follow','configure_feed'].includes(action);
const batch=action=>sensitive(action)?'F304E1':forum(action)||playback(action)?'F304D2':'F304D1';
const posts=[{id:'post',author:'author',text:'PRIVATE_FORUM'}];
const actions={
  gift:{cents:12345,note:'合成赠礼'},
  publish:{action:'publish',text:'合成发布'},reply:{action:'reply',postId:'post',text:'合成回复'},
  vote:{action:'vote',postId:'post',option:1},repost:{action:'repost',postId:'second',enabled:true},
  share:{action:'share',postId:'post'},profile:{action:'profile',name:'Test name',bio:'合成简介',handle:'demo_2'},
  delete_own:{action:'delete_own',postId:'mine'},
  next:{action:'next'},previous:{action:'previous'},
  like:{action:'like',postId:'post',enabled:true},follow:{action:'follow',authorId:'author',enabled:true},
  configure_feed:{action:'configure_feed',posts:1,comments:2,countries:['CN']},
  bubble:{text:'合成共读气泡'},
  create:{action:'create',title:'New playlist'},
  add:{action:'add',queueIndex:1},
  replace:{action:'replace',queueIndex:2,playlistIndex:0}
};
const options=action=>action==='gift'?['give_user_simulated_money','wallet.gift']:forum(action)?['use_x_forum','forum.use']:action==='bubble'?['leave_reading_bubble','book.annotate']:['manage_shared_music','music.control'];
const decide=c=>({approved:true,id:c.id,digest:c.digest});
const exposure=`
globalThis.writeProbe={
  async setup({role,tracks,seed}){
    probe.bookShelf=[{id:'book-a',title:'Reading',charId:role,openedAt:11}];
    if(seed)await useBookStore('readwrite',store=>store.put({id:'progress:book-a',
      readingState:{charId:role,anchor:17,discussion:[]}}));
    probe.musicIndex=0;
    probe.musicInviteRole=role;
    probe.sharedMusicQueue=tracks;
  },
  snapshot:probe.localWriteSnapshot,
  vote(){
    const key='xiaoshouji-demo-v1',stored=JSON.parse(localStorage.getItem(key));
    stored.forum.posts.find(p=>p.id==='mine').poll.vote=0;
    state.forum.posts.find(p=>p.id==='mine').poll.vote=0;
    localStorage.setItem(key,JSON.stringify(stored));
  },
  run(event,ref,permission){
    if(event.writeDigest&&globalThis.directPermit)probe.appToolRequest=(_path,_method,body)=>globalThis.directPermit(body);
    route.roleId=ref.roleRef;
    probe.appToolBinding=ref;
    appToolGranted.set(permission,Date.now()+60000);
    const handler=appToolHandlers(route.roleId,ref,()=>true,event.turnId).get(event.toolName);
    return handler(event.arguments,new AbortController().signal,event);
  },
  ready:()=>!pageWrites.outstandingSaves&&!pageWrites.pendingStateSave
};
`;

export function registerWriteTests({fixture,fixtureSeed,root,bridge,bootstrap,responses,providerResults,events,receipt}){
  for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
    for(const when of ['before','confirmed','permit']){
      test('F304E1 R1 user vote '+protocol+' '+when,async t=>{
        const host=await setup(t,'delete_own',protocol,when==='before'?0:null);
        const {page,read,confirmations,received,receipts,state,audit,permission}=host;
        await page.evaluate(async({bootstrap,role})=>{
          await globalThis.SnowPhoneModelClient.connectCore(bootstrap);
          globalThis.go('profile',role);
        },{bootstrap,role});
        const control=page.locator('[data-app-permission="'+permission+'"]');
        await control.evaluate(el=>{el.closest('details').open=true;});
        await control.click();
        await page.waitForFunction(scope=>globalThis.document.querySelector('[data-app-permission="'+scope+'"]').checked,permission);
        await page.evaluate(role=>globalThis.go('chat',role),role);
        const stored=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('xiaoshouji-demo-v1')).forum);
        const initial=await stored();
        const vote=()=>page.evaluate(()=>globalThis.writeProbe.vote());
        if(when==='before')assert.equal(initial.posts.find(p=>p.id==='mine').poll.vote,0);
        if(when==='confirmed')state.afterDecision=vote;
        let permits=0;
        await page.route('**/app-tools/bridge/permit',async route=>{
          permits++;
          const response=await route.fetch();
          assert.equal(response.status(),200);
          if(when==='permit')await vote();
          await route.fulfill({response});
        });
        await page.locator('#chatForm textarea[name=message]').fill('删除自己的合成帖子');
        await page.locator('#chatForm button[type=submit]').click();
        await page.waitForFunction(()=>/完成|回复失败/.test(globalThis.document.querySelector('#thread')?.innerText),{},{timeout:8500});
        assert.equal(received.length,1);
        assert.equal(confirmations.length,when==='before'?0:1);
        assert.equal(permits,when==='permit'?1:0);
        assert.equal(receipts.some(r=>r.result.status==='success'),false);
        assert.equal(audit.some(r=>r.phase==='completed'),false);
        initial.posts.find(p=>p.id==='mine').poll.vote=0;
        assert.deepEqual(await stored(),initial);
        const snapshot=await read();
        assert.deepEqual(snapshot.operations,[]);
        assert.ok(snapshot.protectedIds.includes('mine'));
      });
    }
  }
  for(const [action,invalid] of Object.entries({
    gift:[{cents:0},{cents:100001},{cents:100,recipient:'b'}],
    delete_own:[{postId:'post'},{postId:'other'},{postId:'parent'},{postId:'voted0'},{postId:'voted1'}],
    publish:[{text:' '},{text:'x',imageDescription:'Do not generate'},{text:'x',stickerIndex:0},{poll:['Yes','No']}],
    reply:[{text:'x',postId:'other'},{text:'x',postId:'post',imageDescription:'Do not generate'}],
    share:[{postId:'other'}],vote:[{postId:'post',option:3}],repost:[{postId:'other',enabled:true}],
    profile:[{name:'abc',bio:'bio',role:'b'}]
  })){
    test('F304E1 rejects invalid target or scope '+action,async t=>{
      const host=await setup(t,action);
      const before=await host.read();
      for(const fields of invalid){
        host.state.args=action==='gift'?fields:{action,...fields};
        const {connectionId}=await host.json(bridge+'/connections',host.reference);
        const response=await host.request('/private-chat',{...host.body,toolConnectionId:connectionId,turnId:randomUUID(),attemptId:randomUUID()});
        const flow=events(response);
        assert.equal((await flow.next()).value.event,'start');
        assert.equal((await flow.next()).value.event,'error');
        await flow.return();
        assert.deepEqual(await host.read(),before);
      }
      assert.equal(host.confirmations.length,0);
      assert.equal(host.received.length,invalid.length);
      assert.deepEqual(host.extra,[]);
    });
  }
  for(const args of [{action:'like',postId:'other',enabled:true},{action:'follow',authorId:'char:b',enabled:true},
    {action:'configure_feed',posts:1,comments:1,countries:['XX']}]){
    test('F304D2 isolated target '+args.action,async t=>{
      const host=await setup(t,args.action);
      const before=await host.read();
      host.state.args=args;
      const flow=events(await host.request('/private-chat',host.body));
      assert.equal((await flow.next()).value.event,'start');
      assert.equal((await flow.next()).value.event,'error');
      await flow.return();
      assert.deepEqual(await host.read(),before);
      assert.equal(host.received.length,1);
      assert.equal(host.confirmations.length,0);
    });
  }
  for(const action of ['next','previous']){
    for(const mode of ['lost','deny','scope','role','revoke','cancel','cut','timeout','overflow','expired','version','wrong','token']){
      test('F304D2 player '+action+' '+mode,async t=>{
        const player=new TrialPlayer(action==='previous'),pending=Promise.withResolvers();
        const initial=player.snapshot(),audit=[];
        const permission='music.control',protocol='openai-compatible';
        const batches=[[{name:'manage_shared_music',args:{action:mode==='wrong'?'list':action}}]];
        let version='a',confirmed=0,lose=mode==='lost';
        const limits=mode==='token'?{tokens:1}:mode==='timeout'?{stepMs:150}:
          mode==='overflow'?{queue:0}:mode==='expired'?{queue:1,waitMs:80}:{};
        const {request,json,body,outbound,reference}=await fixture(t,protocol,{
          production:true,role:mode==='role'?'b':role,permission:mode==='scope'?'calendar.read':permission,batches,limits,
          localWrite:{action,player,read:async()=>assert.fail('Unexpected browser read')},
          strict:{version:()=>version,audit:r=>audit.push(r),confirm:async(c,signal)=>{
            confirmed++;
            if(mode==='version')version='b';
            if(['revoke','cancel','cut','timeout','overflow','expired'].includes(mode)){
              pending.resolve();
              await new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
            }
            return {...decide(c),approved:mode!=='deny'};
          }},
          respond:data=>{
            if(!data.tools&&lose){lose=false;throw Error('Response lost after simulated movement');}
            return responses(protocol,data.tools?0:1,batches);
          }
        });
        const response=await request('/private-chat',body);
        if(mode==='scope'||mode==='role'){
          assert.equal(response.status,403);
          assert.equal(outbound.length,0);
          assert.deepEqual(player.snapshot(),initial);
          return;
        }
        const flow=events(response);
        assert.equal((await flow.next()).value.event,'start');
        if(['revoke','cancel','cut','overflow','expired'].includes(mode)){
          await pending.promise;
          if(mode==='overflow'||mode==='expired'){
            const binding=await json('/app-tools/bindings',{clientInstanceId:randomUUID(),roleRef:role});
            const {challengeId}=await json('/app-tools/permissions/challenges',{reference:binding,permission});
            const grant=await json('/app-tools/permissions',{challengeId},'PUT');
            const connection=await json(bridge+'/connections',grant.reference);
            const blocked=await request('/private-chat',{...body,turnId:randomUUID(),attemptId:randomUUID(),toolConnectionId:connection.connectionId});
            assert.equal(blocked.status,429);
            assert.equal((await blocked.json()).error.code,mode==='overflow'?'agent_queue_full':'agent_queue_expired');
          }
          if(mode==='revoke')await json('/app-tools/permissions/revoke',{reference,permission});
          else if(mode==='cut')await flow.return();
          else await json(bridge+'/cancel',{connectionId:body.toolConnectionId});
        }
        if(mode!=='cut')assert.equal((await flow.next()).value.event,'error');
        await flow.return();
        if(mode==='lost'){
          const moved=player.snapshot();
          assert.equal(moved.revision,1);
          assert.equal(moved.index,action==='next'?1:2);
          assert.equal(moved.playing,initial.playing);
          assert.equal(outbound.length,2);
          const ref=await json('/app-tools/bindings',{clientInstanceId:randomUUID(),roleRef:role});
          const {challengeId}=await json('/app-tools/permissions/challenges',{reference:ref,permission});
          const other=(await json('/app-tools/permissions',{challengeId},'PUT')).reference;
          for(const retry of [true,false]){
            const {connectionId}=await json(bridge+'/connections',other);
            const result=events(await request('/private-chat',{...body,toolConnectionId:connectionId,
              attemptId:randomUUID(),turnId:retry?body.turnId:randomUUID()}));
            assert.equal((await result.next()).value.event,'start');
            assert.equal((await result.next()).value.event,retry?'error':'done');
            await result.return();
            assert.equal(confirmed,retry?1:2);
            assert.equal(player.snapshot().revision,retry?1:2);
            if(retry)assert.deepEqual(player.snapshot(),moved);
          }
          assert.equal(outbound.length,5);
        }else{
          assert.deepEqual(player.snapshot(),initial);
          assert.equal(audit.some(row=>row.phase==='dispatched'),false);
          assert.equal(outbound.length,mode==='token'?0:1);
        }
      });
    }
  }
  registerGeneration({setup,bootstrap,providerResults,bridge,events,receipt});
  async function setup(t,action,protocol='openai-compatible',userVote=null,trial){
    const [name,permission]=options(action);
    const extra=[],audit=[],received=[],confirmations=[],receipts=[],submissions=[];
    let page;
    const state={args:trial?.args??actions[action],mode:'ok',version:'1'};
    const player=playback(action)?new TrialPlayer(action==='next'):undefined;
    const read=()=>player?player.snapshot():page.evaluate(([role,action,generate])=>globalThis.writeProbe.snapshot(role,action,generate),[role,action,!!trial]);
    const provider=createServer(async(req,res)=>{
      let raw='';
      for await(const part of req)raw+=part;
      received.push(JSON.parse(raw));
      const batches=state.mode==='plain'?[]:[[{name,args:state.args}]];
      if(trial)return trial.provider(req,res,received.at(-1),()=>responses(protocol,JSON.parse(raw).tools?0:1,batches).text());
      res.writeHead(200,{'content-type':'text/event-stream'});
      res.end(await responses(protocol,JSON.parse(raw).tools?0:1,batches).text());
    }).listen(0,'127.0.0.1');
    await once(provider,'listening');
    t.after(()=>{provider.closeAllConnections();provider.close();});
    const host=await fixture(t,protocol,{production:true,role,permission,batches:[],
      onResponse(response){if(!trial)authorizedBodies.set(response,{protocolDone(){},check(){if(state.modelRevoked)throw Error('Revoked');}});},
      imageFixture:!!trial,limits:trial?.limits,localWrite:{action,read,player,generation:trial?.config},
      strict:{audit:row=>audit.push(row),version:()=>state.version,confirm:async(c,signal)=>{
        confirmations.push(c);
        assert.equal(c.role,role);
        assert.match(c.targetDigest,/^[a-f0-9]{64}$/);
        if(state.mode==='revoke'){
          state.pending.resolve();
          return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
        }
        if(state.afterDecision)await state.afterDecision();
        if(state.mode==='stale')state.version+='1';
        if(state.mode==='deny')return {...decide(c),approved:false};
        return decide(c);
      }},
      respond:async(body,signal,url)=>{
        const child=body.prompt||body.stream===false||url.pathname.endsWith(':generateContent');
        const response=await fetch('http://127.0.0.1:'+provider.address().port+(child?'/child':'/main'),
          {method:'POST',body:JSON.stringify(body),redirect:'error',signal});
        if(trial&&trial.mode!=='missing'&&response.ok)trial.config.receipts.set(response,
          {currency:trial.mode==='mixed'&&child?'USD':'TST',micros:body.prompt?75:child?34:23});
        return response;
      }});
    const browser=await chromium.launch();
    t.after(()=>browser.close());
    const ctx=await browser.newContext();
    const seed=structuredClone(fixtureSeed);
    seed.roles[0].id=role;
    if(action==='delete_own')seed.settings.systemLanguage='zh-CN';
    if(trial)seed.settings.charAutoImage=trial.images;
    if(forum(action))seed.forum={posts:[...posts,{id:'other',author:'char:b',text:'PRIVATE_OTHER'}],
      likes:{post:1},following:['author'],reposts:{},charActors:{'char:b':{likes:{other:1}}}};
    seed.settings.reversePeek={mode:'all'};
    seed.sharedMusicPlaylists={b:{title:'PRIVATE_OTHER',tracks:[]}};
    if(action!=='create')seed.sharedMusicPlaylists[role]={title:'Shared',tracks:[tracks[0]]};
    if(sensitive(action)&&forum(action)){
      seed.forum.posts[0]={id:'post',author:'author',text:'Synthetic share',poll:{options:['Yes','No']}};
      for(const id of ['mine','mine2'])seed.forum.posts.push({id,author:'char:'+role,text:'Own'});
      seed.forum.posts.push({id:'second',author:'author',text:'Vote',poll:{options:['Yes','No']}});
    }
    if(action==='delete_own'){
      seed.forum.posts.find(p=>p.id==='mine').poll={options:['Yes','No'],vote:userVote};
      for(const vote of [0,1])seed.forum.posts.push({id:'voted'+vote,author:'char:'+role,text:'Protected',poll:{options:['Yes','No'],vote}});
      seed.forum.posts.push({id:'parent',author:'char:'+role,text:'Not a leaf'},
        {id:'child',parent:'parent',author:'char:b',text:'PRIVATE_CHILD'});
    }
    if(action==='gift')seed.wallet={nextSalaryMonth:99999,ledger:[{id:'opening',kind:'opening',cents:100,createdAt:1}]};
    await ctx.addInitScript(value=>{
      if(!localStorage.getItem('xiaoshouji-demo-v1'))localStorage.setItem('xiaoshouji-demo-v1',JSON.stringify(value));
    },seed);
    await ctx.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin.endsWith('googleapis.com')||url.origin.endsWith('gstatic.com'))return route.abort();
      if(url.origin!==host.address||url.pathname.startsWith('/api/music/')||url.pathname.startsWith(root+'/language/')){
        extra.push(url.pathname);
        return route.abort();
      }
      if(url.pathname===root+'/private-chat')submissions.push(req.postDataJSON());
      if(url.pathname===root+bridge+'/results')receipts.push(req.postDataJSON());
      if(['/storage/legacy-store.js','/storage/snapshot.js'].includes(url.pathname))
        return route.fulfill({path:fileURLToPath(new URL('../..'+url.pathname,import.meta.url)),contentType:'text/javascript'});
      if(url.pathname==='/snow-phone'){
        const response=await route.fetch();
        return route.fulfill({response,body:probePhone(await response.text(),exposure)});
      }
      return route.continue();
    });
    const load=async(seed=false)=>{
      page=await ctx.newPage();
      if(!playback(action))await page.exposeFunction('directPermit',async value=>{
        await trial?.beforePermit?.();
        const reply=await host.request(bridge+'/permit',value);
        return {ok:reply.status===200};
      });
      page.on('pageerror',error=>t.diagnostic(error.message));
      await page.goto(host.address+'/snow-phone',{waitUntil:'domcontentloaded'});
      await page.waitForFunction(()=>globalThis.writeProbe.ready());
      await page.evaluate(value=>globalThis.writeProbe.setup(value),{role,tracks,seed});
      return page;
    };
    await load(true);
    return {...host,load,page,read,state,extra,audit,received,confirmations,receipts,submissions,name,permission};
  }
  for(const action of Object.keys(actions).filter(a=>!sensitive(a)&&!playback(a))){
    for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
      for(const mode of ['revoked','cancel']){
        test('integration local permit '+protocol+' '+action+' '+mode,async t=>{
          const {state,body,request,page,read,reference,permission,received}=await setup(t,action,protocol);
          const before=await read(),flow=events(await request('/private-chat',body));
          assert.equal((await flow.next()).value.event,'start');
          const next=(await flow.next()).value;
          assert.equal(next.event,'tool_request');
          if(mode==='cancel')await request(bridge+'/cancel',{connectionId:body.toolConnectionId});
          else state.modelRevoked=true;
          const result=await page.evaluate(data=>globalThis.writeProbe.run(...data),[next.data,reference,permission]).catch(()=>null);
          const after=await read();
          await request(bridge+'/cancel',{connectionId:body.toolConnectionId});
          await flow.return();
          assert.deepEqual(after,before);
          assert.equal(result,null);
          assert.equal(received.length,1);
        });
      }
    }
  }
  for(const action of Object.keys(actions)){
    for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
      test(batch(action)+' browser '+protocol+' '+action,async t=>{
        const {page,read,received,confirmations,audit,receipts,submissions,name,permission,extra}=await setup(t,action,protocol);
        await page.evaluate(async({bootstrap,role})=>{
          await globalThis.SnowPhoneModelClient.connectCore(bootstrap);
          globalThis.go('profile',role);
        },{bootstrap,role});
        const control=page.locator('[data-app-permission="'+permission+'"]');
        await control.evaluate(el=>{el.closest('details').open=true;});
        await control.click();
        await page.waitForFunction(scope=>globalThis.document.querySelector('[data-app-permission="'+scope+'"]').checked,permission);
        await page.evaluate(async value=>{
          globalThis.go('chat',value.role);
          await globalThis.writeProbe.setup(value);
        },{role,tracks});
        const before=await read();
        await page.locator('#chatForm textarea[name=message]').fill('执行合成操作');
        const start=performance.now();
        await page.locator('#chatForm button[type=submit]').click();
        await page.waitForFunction(()=>/完成|回复失败/.test(globalThis.document.querySelector('#thread')?.innerText),{},{timeout:8500});
        t.diagnostic('visible ms '+Math.round(performance.now()-start));
        assert.equal(received.length,2,JSON.stringify({audit,receipts,extra}));
        assert.equal(confirmations.length,1);
        assert.equal(receipts.length,playback(action)?0:1);
        assert.equal(submissions.length,1);
        if(!playback(action))assert.equal(receipts[0].result.value.status,'ok');
        assert.equal(received[0].tools.length,1);
        const def=received[0].tools[0],wire=def.function??def.functionDeclarations?.[0]??def;
        assert.equal(wire.name,name);
        if(sensitive(action)){
          assert.equal(confirmations[0].risk,4);
          if(action==='gift')assert.equal(confirmations[0].recipient,'user');
          assert.doesNotMatch(JSON.stringify(audit),/PRIVATE_|合成|12345|demo_2|Synthetic share|char-gift|char:|targetDigest/);
          assert.deepEqual(confirmations[0].args,actions[action]);
          assert.doesNotMatch(JSON.stringify(wire),/stickerIndex|imageDescription|location|poll"/);
        }
        if(action!=='bubble'&&action!=='gift')assert.equal((wire.parameters??wire.parametersJsonSchema??wire.input_schema).properties.action.const,action);
        assert.equal(received[1].tools,undefined);
        assert.deepEqual(providerResults(protocol,received[1]),[['id-0-0',playback(action)?
          {status:'ok',title:action==='next'?'Second':'Third',playing:action==='next'}:receipts[0].result.value]]);
        for(const phase of ['confirmed','dispatched','accepted','completed'])assert.equal(audit.filter(r=>r.phase===phase).length,1);
        assert.doesNotMatch(JSON.stringify([received,submissions,receipts,audit]),/PRIVATE_|targetDigest|writeDigest|phonePreview|musicComments|readingPosition/);
        assert.deepEqual(extra,[]);
        const after=await read();
        assert.notDeepEqual(after,before);
        if(playback(action))assert.deepEqual(after,{role,index:action==='next'?1:2,revision:1,
          title:action==='next'?'Second':'Third',playing:action==='next'});
        else if(action==='gift'){
          const transfer='char-gift:'+role+':'+submissions[0].turnId;
          assert.equal(after.ledger.length,2);
          assert.equal(after.ledger[1].id,'transfer:'+transfer);
          assert.equal(after.ledger[1].cents,12345);
          assert.deepEqual(after.transfers,[{id:transfer,cents:12345,note:actions.gift.note,at:after.ledger[1].at}]);
        }else if(sensitive(action)){
          assert.equal(after.operations.length,1);
          const id=receipts[0].result.value.id;
          if(action==='publish'||action==='reply')assert.deepEqual(after.posts[0],{id,author:'char:'+role,
            text:actions[action].text,parent:actions[action].postId??null,options:[]});
          if(action==='share')assert.deepEqual(after.shares,[{id,post:'post',text:'Synthetic share'}]);
          if(action==='profile')assert.deepEqual(after.profile,{name:'Test name',bio:'合成简介',handle:'demo_2'});
          if(action==='delete_own')assert.deepEqual(after.posts,before.posts.filter(p=>p.id!=='mine'));
          if(action==='vote')assert.deepEqual(after.votes,[['post',1]]);
          if(action==='repost')assert.deepEqual(after.reposts,['second']);
        }else if(forum(action)){
          assert.equal(after.operations.length,1);
          assert.deepEqual(after.likes,action==='like'?['post']:[]);
          assert.deepEqual(after.following,action==='follow'?['author']:[]);
          assert.deepEqual(after.preferences,action==='configure_feed'?{posts:1,comments:2,countries:['CN']}:null);
        }else if(action==='bubble')assert.deepEqual(after.discussion,[{anchor:17,answer:actions.bubble.text,
          operation:'char-bubble:'+submissions[0].turnId}]);
        else assert.deepEqual(after.playlist,{title:action==='create'?'New playlist':'Shared',
          tracks:action==='create'?[]:action==='add'?tracks.slice(0,2):[tracks[2]]});
        await page.waitForFunction(()=>JSON.parse(localStorage.getItem('xiaoshouji-demo-v1')).messages.some(m=>m.text==='完成'),{},{timeout:8500});
        const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('xiaoshouji-demo-v1')));
        assert.equal(saved.messages.filter(m=>m.text==='完成').length,1);
        assert.deepEqual(saved.sharedMusicPlaylists.b,{title:'PRIVATE_OTHER',tracks:[]});
        if(forum(action)){
          assert.deepEqual(saved.forum.charActors['char:b'],{likes:{other:1}});
          assert.deepEqual(saved.forum.likes,{post:1});
          assert.deepEqual(saved.forum.following,['author']);
        }
        t.diagnostic('tools bytes '+Buffer.byteLength(JSON.stringify(received[0].tools)));
      });
    }
  }

  for(const action of Object.keys(actions)){
    if(playback(action))continue;
    test(batch(action)+' cross-page proof and no replay '+action,async t=>{
      const host=await setup(t,action);
      const {json,request,state,read,load,permission,body,confirmations,audit,received}=host;
      const initial=await read();
      const bind=async()=>{
        const reference=await json('/app-tools/bindings',{clientInstanceId:randomUUID(),roleRef:role});
        const {challengeId}=await json('/app-tools/permissions/challenges',{reference,permission});
        return (await json('/app-tools/permissions',{challengeId},'PUT')).reference;
      };
      const attempt=async(ref,turnId,mode,page)=>{
        state.mode=mode;
        const {connectionId}=await json(bridge+'/connections',ref);
        const count=received.length;
        const input={...body,turnId,attemptId:randomUUID(),toolConnectionId:connectionId};
        const flow=events(await request('/private-chat',input));
        assert.equal((await flow.next()).value.event,'start');
        if(mode==='revoke'){
          await state.pending.promise;
          await json('/app-tools/permissions/revoke',{reference:ref,permission});
        }
        const next=(await flow.next()).value;
        if(mode==='late-revoke'){
          assert.equal(next.event,'tool_request');
          await json('/app-tools/permissions/revoke',{reference:ref,permission});
          await assert.rejects(page.evaluate(data=>globalThis.writeProbe.run(...data),[next.data,ref,permission]),/tool_confirmation_stale/);
          assert.equal((await flow.next()).value.event,'error');
        }else if(['lost','ok','forged','drift'].includes(mode)){
          assert.equal(next.event,'tool_request',JSON.stringify(next));
          const r=receipt(next);
          if(mode==='forged'){
            r.result.value=action==='gift'?{status:'ok',cents:actions.gift.cents}:forum(action)?{status:'ok'}:action==='bubble'?{status:'ok',title:'Reading'}:
              {status:'ok',title:action==='create'?'New playlist':'Shared',count:action==='create'?0:action==='add'?2:1};
          }else if(mode==='drift'){
            const changed=structuredClone(next.data);
            changed.writeDigest='0'.repeat(64);
            await assert.rejects(page.evaluate(data=>globalThis.writeProbe.run(...data),[changed,ref,permission]),/tool_state_conflict/);
          }else{
            r.result.value=await page.evaluate(data=>globalThis.writeProbe.run(...data),[next.data,ref,permission]);
            assert.equal(r.result.value.status,'ok');
          }
          if(mode==='lost'||mode==='drift')await json(bridge+'/cancel',{connectionId});
          else{
            assert.equal((await request(bridge+'/results',{...r,toolCallId:'bad'})).status,409);
            assert.equal((await request(bridge+'/results',r)).status,mode==='forged'?409:200);
            if(mode==='forged')await json(bridge+'/cancel',{connectionId});
          }
          const terminal=(await flow.next()).value;
          assert.equal(terminal.event,mode==='ok'?'done':'error',JSON.stringify(terminal));
          assert.ok([409,410].includes((await request(bridge+'/results',r)).status));
        }else assert.equal(next.event,'error',JSON.stringify(next));
        assert.equal(received.length,count+(mode==='ok'?2:1));
        await flow.return();
      };
      let ref=await bind();
      for(const mode of ['plain','deny','stale','forged','drift','revoke']){
        if(mode==='revoke')state.pending=Promise.withResolvers();
        await attempt(ref,randomUUID(),mode,host.page);
        assert.deepEqual(await read(),initial);
      }
      if(sensitive(action)){
        await attempt(await bind(),randomUUID(),'late-revoke',host.page);
        assert.deepEqual(await read(),initial);
      }
      ref=await bind();
      const turn=randomUUID();
      await attempt(ref,turn,'lost',host.page);
      const applied=await read();
      assert.notDeepEqual(applied,initial);
      const second=await load();
      const other=await bind();
      const prior=confirmations.length;
      await attempt(other,turn,'retry',second);
      assert.equal(confirmations.length,prior);
      assert.deepEqual(await read(),applied);
      if(sensitive(action)){
        state.args=action==='delete_own'?{action,postId:'mine2'}:action==='vote'?{action,postId:'second',option:0}:
          action==='profile'?{...actions.profile,bio:'Updated'}:action==='repost'?{...actions.repost,enabled:false}:actions[action];
      }else if(forum(action))state.args=action==='configure_feed'?{...actions[action],posts:2}:{...actions[action],enabled:false};
      else if(action==='create'){
        // A user removes the synthetic playlist before creating a different one.
        await second.evaluate(role=>{
          const key='xiaoshouji-demo-v1',data=JSON.parse(localStorage.getItem(key));
          delete data.sharedMusicPlaylists[role];
          localStorage.setItem(key,JSON.stringify(data));
        },role);
        await load();
        state.args={action,title:'Different'};
      }else if(action==='bubble')state.args={text:'Second bubble'};
      else state.args=action==='add'?{action,queueIndex:2}:{action,queueIndex:1,playlistIndex:0};
      await attempt(other,randomUUID(),'ok',action==='create'?await load():second);
      assert.equal(confirmations.length,prior+1);
      const final=await read();
      if(sensitive(action)){
        if(action==='gift'){
          assert.equal(final.transfers.length,2);
          assert.equal(final.ledger.length,3);
          assert.equal(final.transfers[0].id,'char-gift:'+role+':'+turn);
        }else{
          assert.equal(final.operations.length,2);
          if(action==='share')assert.equal(final.shares.length,2);
          if(action==='delete_own')assert.equal(final.posts.length,initial.posts.length-2);
          if(['reply','publish'].includes(action))assert.equal(final.posts.length,initial.posts.length+2);
          if(action==='vote')assert.equal(final.votes.length,2);
          if(action==='profile')assert.equal(final.profile.bio,'Updated');
          if(action==='repost')assert.deepEqual(final.reposts,[]);
        }
      }else if(forum(action)){
        assert.equal(final.operations.length,2);
        assert.deepEqual(final.likes,[]);
        assert.deepEqual(final.following,[]);
        if(action==='configure_feed')assert.equal(final.preferences.posts,2);
      }else if(action==='bubble'){
        assert.deepEqual(final.discussion.map(item=>[item.anchor,item.answer]),[[17,actions.bubble.text],[17,'Second bubble']]);
        assert.equal(final.discussion[0].operation,'char-bubble:'+turn);
      }else assert.deepEqual(final.playlist,action==='create'?{title:'Different',tracks:[]}:
        {title:'Shared',tracks:action==='add'?tracks:[tracks[1]]});
      assert.ok(audit.some(row=>row.phase==='unknown'));
      assert.equal(audit.filter(row=>row.phase==='completed').length,1);
      assert.doesNotMatch(JSON.stringify(audit),/PRIVATE_|bubble:|Second bubble|Different|track-/);
    });
  }

  for(const action of Object.keys(actions)){
    for(const mode of ['scope','role','wrong','args','timeout','cancel','binding','revoke-after','overflow','expired',
      'token','version','bad-confirm','forged','tamper','in-flight','cut']){
      if(playback(action))continue;
      test(batch(action)+' protected '+action+' '+mode,async t=>{
        const [name,permission]=options(action);
        const pending=Promise.withResolvers(),audit=[];
        const before=action==='gift'?{role,recipient:'user',month:99999,ledger:[],transfers:[]}:
          sensitive(action)?{role,posts:[{id:'post',author:'author',text:'Hello',parent:null,options:['Yes','No']},
            {id:'mine',author:'char:'+role,text:'Own',parent:null,options:[],userVoted:false},
            {id:'second',author:'author',text:'Vote',parent:null,options:[]}],protectedIds:[],reposts:[],votes:[],
            profile:{name:'',bio:'',handle:''},shares:[],operations:[]}:forum(action)?{role,posts,preferences:null,likes:[],following:[],operations:[]}:action==='bubble'?{role,bookId:'book-a',title:'Reading',anchor:17,discussion:[]}:
          {role,index:0,queue:tracks,playlist:action==='create'?null:{title:'Shared',tracks:[tracks[0]]}};
        let current=structuredClone(before),checks=0,confirmed=0;
        const args=mode==='args'?{...actions[action],approved:true}:actions[action];
        const batches=[[mode==='wrong'?{name:'get_character_schedule',args:{}}:{name,args}]];
        const limits=mode==='token'?{tokens:1}:mode==='timeout'?{stepMs:120}:
          mode==='overflow'?{queue:0}:mode==='expired'?{queue:1,waitMs:80}:{};
        const {request,json,body,outbound,reference}=await fixture(t,'openai-compatible',{
          production:true,permission:mode==='scope'?'calendar.read':permission,role:mode==='role'?'b':role,batches,limits,
          localWrite:{action,read:async(_role,_page,signal)=>{
            checks++;
            if(mode==='in-flight'&&checks===3){
              pending.resolve();
              await new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
            }
            return current;
          }},
          strict:{version:()=> 'version',audit:row=>audit.push(row),confirm:async(c,signal)=>{
            confirmed++;
            if(mode==='timeout')await new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
            if(mode==='version')current=action==='bubble'?{...current,anchor:19}:{...current,index:2};
            return mode==='bad-confirm'?{...decide(c),digest:'wrong'}:decide(c);
          }},
          respond:(_data)=>responses('openai-compatible',0,batches)
        });
        const response=await request('/private-chat',body);
        if(mode==='scope'||mode==='role'){
          assert.equal(response.status,403);
          assert.equal(outbound.length,0);
          assert.equal(checks,0);
          return;
        }
        const flow=events(response);
        assert.equal((await flow.next()).value.event,'start');
        const event=(await flow.next()).value;
        if(['wrong','args','version','bad-confirm','token','timeout'].includes(mode)){
          assert.equal(event.event,'error');
          assert.equal(confirmed,['version','bad-confirm','timeout'].includes(mode)?1:0);
          assert.equal(audit.some(r=>r.phase==='dispatched'),false);
        }else{
          assert.equal(event.event,'tool_request');
          const r=receipt(event);
          const result=action==='gift'?{status:'ok',cents:actions.gift.cents}:
            ['share','publish','reply'].includes(action)?{status:'ok',id:randomUUID()}:forum(action)?{status:'ok'}:action==='bubble'?{status:'ok',title:'Reading'}:
            {status:'ok',title:action==='create'?'New playlist':'Shared',count:action==='create'?0:action==='add'?2:1};
          r.result.value=result;
          {
            const {result:_,...identity}=r;
            const permit={...identity,reference,digest:event.data.writeDigest,toolName:name,args};
            const ask=body=>request(bridge+'/permit',body);
            assert.equal((await request(bridge+'/results',r)).status,409);
            assert.equal((await ask({...permit,args:{...args,extra:true}})).status,409);
            assert.equal((await ask({...permit,turnId:randomUUID()})).status,409);
            if(mode==='revoke-after'){
              await json('/app-tools/permissions/revoke',{reference,permission});
              assert.ok([403,409,410].includes((await ask(permit)).status));
            }else{
              assert.equal((await ask(permit)).status,200);
              assert.equal((await ask(permit)).status,409);
            }
          }
          if(mode==='overflow'||mode==='expired'){
            const binding=await json('/app-tools/bindings',{clientInstanceId:randomUUID(),roleRef:role});
            const {challengeId}=await json('/app-tools/permissions/challenges',{reference:binding,permission});
            const grant=await json('/app-tools/permissions',{challengeId},'PUT');
            const {connectionId}=await json(bridge+'/connections',grant.reference);
            const refused=await request('/private-chat',{...body,turnId:randomUUID(),attemptId:randomUUID(),toolConnectionId:connectionId});
            assert.equal(refused.status,429);
            assert.equal((await refused.json()).error.code,mode==='overflow'?'agent_queue_full':'agent_queue_expired');
          }
          if(mode==='in-flight'){
            const posting=request(bridge+'/results',r);
            await pending.promise;
            assert.equal((await request(bridge+'/results',r)).status,409);
            await json('/app-tools/permissions/revoke',{reference,permission});
            assert.ok([403,409,410].includes((await posting).status));
          }else if(mode==='binding'){
            await json('/app-tools/bindings',{clientInstanceId:reference.clientInstanceId,roleRef:'b'});
          }else if(mode==='revoke-after'){
            assert.equal(outbound.length,1);
          }else if(mode==='cut'){
            await flow.return();
            assert.equal(outbound.length,1);
            return;
          }else{
            if(mode==='forged'||mode==='tamper'){
              if(mode==='tamper')current=action==='gift'?{...before,ledger:[{id:'transfer:char-gift:'+role+':'+body.turnId,
                cents:actions.gift.cents,at:1}]}:sensitive(action)?{...before,operations:[['fake','']]}:action==='bubble'?{...before,discussion:[{operation:'char-bubble:'+body.turnId,
                anchor:18,answer:args.text}]}:{...before,playlist:{title:result.title,tracks:[tracks[1],tracks[0]]}};
              assert.equal((await request(bridge+'/results',r)).status,409);
            }
            await json(bridge+'/cancel',{connectionId:body.toolConnectionId});
          }
          assert.equal((await flow.next()).value.event,'error');
          assert.ok([409,410].includes((await request(bridge+'/results',r)).status));
        }
        assert.equal(outbound.length,mode==='token'?0:1);
        assert.equal(audit.some(r=>r.phase==='completed'),false);
        assert.equal((await request('/private-chat',body)).status,409);
        await flow.return();
      });
    }
  }
}
