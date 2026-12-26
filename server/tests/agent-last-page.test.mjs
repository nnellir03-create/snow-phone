import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {setImmediate} from 'node:timers/promises';
import test from 'node:test';
import {chromium} from 'playwright';
import {accountClient} from '../dist/core/account-page.js';
import {contact,ModelQueue} from '../dist/core/account-jobs.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {pluginPromptsV1} from '../dist/prompts.js';
import {createCore} from '../dist/core/app.js';

test('the account host cannot inherit a standalone offline worker',()=>{
  for(const worker of ['wake','daily','backgroundDispatch','managed']){
    assert.throws(()=>createCore({accountId:randomUUID(),[worker]:{}}),/Account work requires a live page/);
  }
});

// Real tab and HTTP disconnects. Only the local transport and the plugin are synthetic.
for(const single of [false,true])for(const pause of ['discovery','invocation'])test(
  (single?'single decision · ':'')+'last page closes during '+pause,{timeout:30000},async t=>{
  const config=new ConfigRepository(':memory:'),queue=new ModelQueue(1);
  const base='https://synthetic.example/v1/';
  config.approve(base,0);
  config.activate(config.save({base,key:'fixture',model:'mock',label:'mock',parameters:{},protocol:'openai-compatible'},1),2);
  const candidate={time:Date.now()-100,key:'a',context:{history:[{author:'user',text:'那杭州呢？'}]},fingerprint:'stable'};
  const repo={contactCandidate:()=>candidate};
  const calls=[],claimed=new Set();
  const ready=Promise.withResolvers(),unblock=Promise.withResolvers(),closed=Promise.withResolvers();
  const waiting=Promise.withResolvers(),cancelled=Promise.withResolvers(),completed=Promise.withResolvers();
  const plugin={tools:()=>[{
    name:'lookup',description:pluginPromptsV1.tool,metadata:{title:'Synthetic',summary:'Synthetic lookup'},
    readOnly:true,inputSchema:{type:'object',properties:{},additionalProperties:false},
    current:()=>true,validateArguments:()=>true,
    async invoke(){
      calls.push('plugin');
      ready.resolve();
      await unblock.promise;
      return 'late';
    }
  }]};
  const transport=async(_,input)=>{
    assert.ok(input.beforeSend());
    calls.push('model');
    const first=calls.length===1;
    if(first&&pause==='discovery'){ready.resolve();await unblock.promise;}
    if(single){
      assert.ok(first);
      const content=JSON.stringify({decision:'send',text:'Synthetic check-in.',action:{name:'sp_ext_lookup',arguments:{}}});
      return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content}}]});
    }
    const name=first?'use_package':'sp_ext_lookup';
    const args=first?{packages:['plugins']}:{};
    return Response.json({choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:null,
      tool_calls:[{id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]}}]});
  };
  const server=createServer(async(req,res)=>{
    if(req.url==='/'){
      res.setHeader('Content-Type','text/html');
      return res.end('<!doctype html><meta name="snow-account" content="synthetic"><body>Test</body>');
    }
    const wake=req.url==='/api/v1/b2/account-wake';
    if(!wake&&req.url!=='/api/v1/b2/image/generate')return res.end('{}');
    req.resume();
    const stop=new AbortController();
    res.once('close',()=>{stop.abort();if(wake)closed.resolve();});
    if(!wake)waiting.resolve();
    let release;
    try{
      release=await queue.acquire(false,stop.signal);
      if(!wake)calls.push('image');
      else await contact({role:'a',zone:'UTC',mcp:true},repo,config,transport,key=>{
        if(claimed.has(key))return false;
        claimed.add(key);
        return true;
      },()=>!stop.signal.aborted,undefined,stop.signal,undefined,'session',plugin,single);
      res.end('{}');
    }catch(error){
      if(!stop.signal.aborted)ready.reject(error);
      res.destroy();
    }finally{
      release?.();
      (wake?completed:cancelled).resolve();
    }
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{unblock.resolve();server.closeAllConnections();server.close();config.close();});
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const context=await browser.newContext();
  async function open(){
    const page=await context.newPage();
    await page.goto('http://127.0.0.1:'+server.address().port+'/');
    await page.addScriptTag({content:accountClient});
    return page;
  }
  const send=(page,path)=>page.evaluate(path=>{
    void fetch('/api/v1/b2/'+path,{method:'POST',body:'{}'}).catch(()=>{});
  },path);
  const active=await open(),other=await open();
  await send(active,'account-wake');
  await ready.promise;
  await send(other,'image/generate');
  await waiting.promise;
  await other.close();
  await cancelled.promise;
  const expected=pause==='discovery'?['model']:single?['model','plugin']:['model','model','plugin'];
  assert.deepEqual(calls,expected);
  await active.close();
  await closed.promise;
  unblock.resolve();
  await completed.promise;
  await setImmediate();
  assert.deepEqual(calls,expected);
  const reopened=await open();
  await reopened.evaluate(()=>fetch('/api/v1/b2/account-wake',{method:'POST',body:'{}'}));
  assert.deepEqual(calls,expected);
});
