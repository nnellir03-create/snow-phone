import test from 'node:test';
import assert from 'node:assert/strict';
import {openAccount,origin} from './web-account-fixture.mjs';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';

test('account vector form lists remote models and reuses a device-only key after saving',async t=>{
  const key='synthetic-test-only',calls=[];
  const {page,failures}=await openAccount(t,{roles:[{id:'a',name:'林舟',permissions:{}}],user:{name:'User'},messages:[],settings:{behavior0:true,behavior1:true}},undefined,options=>{
    options.repository.close();
    const repository=new ConfigRepository(':memory:',true);
    const app=createCore({...options,repository,chat:{...options.chat,transport:async(url,req)=>{
      calls.push(url.pathname);
      assert.equal(url.host,'vectors.example');
      const expected=url.pathname.startsWith('/facts/')?'synthetic-facts-only':key;
      assert.equal(req.headers.Authorization??req.headers.authorization,'Bearer '+expected);
      if(url.pathname==='/error/models')return new Response(key,{status:401});
      if(req.method==='GET')return Response.json({data:[{id:expected},{id:'cedar-small'},{id:'cedar-small'},{id:'cedar-large'}]});
      return Response.json({data:JSON.parse(req.body).input.map((_,index)=>({index,embedding:[1,0]}))});
    }}});
    // The socket fixture bypasses the external account proxy. Apply its request-local device scope.
    const emit=app.server.emit.bind(app.server);
    app.server.emit=(type,...args)=>{
      if(type!=='request')return emit(type,...args);
      const [req,res]=args;
      const data=JSON.parse(Buffer.from(req.headers['x-sp-device']||'W10=','base64').toString());
      void repository.device.run(data,()=>new Promise(resolve=>{
        res.once('close',resolve);emit(type,...args);
      }));
      return true;
    };
    return app;
  });
  const tap=id=>page.locator('[data-mem="'+id+'"]').tap();
  const field=id=>page.locator('[data-fact="'+id+'"]');
  const shot=async id=>{
    await page.waitForTimeout(250);
    assert.ok(await page.locator('#snow-space').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if(process.env.MEMORY_SHOTS)await page.screenshot({path:'/tmp/embedding-'+id+'.png'});
  };
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.tap('#dock [data-go=settings]');await page.tap('[data-go=language]');
  await page.selectOption('[data-setting=systemLanguage]','zh-CN');
  await page.waitForTimeout(700);
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.evaluate(async secret=>{
    const api=globalThis.SnowPhoneModelClient;
    const state=await api.modelSettings('/settings');
    const saved=await api.modelSettings('/settings',{method:'POST',body:{revision:state.revision,label:'Facts',base:'https://vectors.example/facts/',
      key:secret,approveUpstream:true,protocol:'openai-compatible',model:'facts',parameters:{}}});
    await api.modelSettings('/settings-memory',{method:'PATCH',body:{revision:saved.revision,organize:saved.id,summary:null}});
  },'synthetic-facts-only');
  await page.tap('#dock [data-go=messages]');await page.tap('[data-role=a]');
  await page.tap('[data-menu=chatInsights]');await tap('memory');
  const back=()=>page.locator('.page-heading [data-action=back]').tap();
  await tap('library');await tap('addMenu');await tap('noteForm');
  await field('title').fill('列车座位');await field('content').fill('坐火车时喜欢靠窗。');await tap('catWrite');
  await page.locator('.record').filter({hasText:'列车座位'}).waitFor();
  await tap('dock:catalog');await tap('documents');await tap('docForm');
  await field('title').fill('乘车指南');await field('content').fill('出站时请随身携带车票。\n\n行李架位于座位上方。');
  await tap('catAttach');await page.locator('[data-mem^="catRead:"]').first().waitFor();
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.tap('#dock [data-go=messages]');await page.tap('[data-role=a]');
  await page.tap('[data-menu=chatInsights]');await tap('memory');await tap('vector');
  await tap('catListVector');
  await field('embedChoice').selectOption('cedar-small');
  assert.equal(await field('embedBase').inputValue(),'https://vectors.example/facts/');
  assert.ok(await page.locator('[data-embedding-key]').isDisabled());
  await field('embedDimensions').fill('2');
  await shot('reuse');
  await field('embedSource').selectOption('own');
  await field('embedBase').fill('https://vectors.example/v1');
  await page.locator('[data-embedding-key]').fill(key);
  await tap('catListVector');
  await field('embedChoice').selectOption('cedar-large');
  assert.equal(await field('embedChoice').locator('option').count(),3);
  await field('embedDimensions').fill('2');
  await shot('choices');
  await tap('catSaveVector');
  await page.tap('dialog[data-phone-question] [value=accept]');
  await page.locator('[data-mem=catDisableVector]').waitFor();
  assert.equal(await page.locator('[data-embedding-key]').inputValue(),'');
  assert.ok(!(await page.content()).includes(key));
  await tap('catListVector');
  await field('embedChoice').selectOption('cedar-small');
  assert.deepEqual(calls,['/facts/models','/v1/models','/v1/models']);
  await field('embedDimensions').fill('2');
  await shot('saved');
  await back();await tap('indexer');
  await tap('reindex');await page.tap('dialog[data-phone-question] [value=accept]');
  await page.getByText('2D × 1',{exact:true}).waitFor();
  assert.ok(calls.includes('/v1/embeddings'));
  await page.getByText('2D × 2',{exact:true}).waitFor();
  await shot('current');
  await back();await tap('vector');await tap('catDisableVector');
  await page.locator('[data-mem=catDisableVector]').waitFor({state:'detached'});
  await back();await tap('indexer');
  await page.getByText('历史留存').locator('..').getByText('2D × 1').waitFor();
  await page.getByText('历史留存').locator('..').getByText('2D × 2').waitFor();
  await shot('history');
  await back();await tap('vector');await field('embedSource').selectOption('own');
  const checkFailure=async(base,status)=>{
    await field('embedBase').fill(base);
    await page.locator('[data-embedding-key]').fill(key);
    const response=page.waitForResponse(r=>r.url().endsWith('/draft-models'));
    await tap('catListVector');
    const result=await response;
    assert.equal(result.status(),status);
    assert.ok(!(await result.text()).includes(key));
    assert.deepEqual(failures.shift(),['/api/v1/b2/draft-models',status]);
    await page.locator('[data-embed-notice]:not(:empty)').waitFor();
  };
  const before=calls.length;
  await checkFailure('http://127.0.0.1/v1',422);
  assert.equal(calls.length,before);
  await checkFailure('https://vectors.example/error',502);
  assert.equal(calls.at(-1),'/error/models');
  assert.ok(await field('embedModel').isVisible());
});
