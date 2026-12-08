import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {test} from 'node:test';
import {createB1} from '../dist/b1/app.js';
import {chromium} from 'playwright';

test('B1 page sends one explicit request per mode and clears secrets on reload', {timeout:15000}, async t=>{
  const socket=createServer();
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
  const {port}=socket.address();
  await new Promise(resolve=>socket.close(resolve));
  const calls=[];
  const app=createB1({port,token:'fixture-bootstrap',transport:async(url,request)=>{
    const data=JSON.parse(Buffer.from(request.body).toString());
    calls.push({url:url.href,stream:data.stream,model:data.model});
    return data.stream
      ?new Response('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}})
      :Response.json({choices:[{message:{content:'OK'}}]});
  }});
  await app.listen({host:'127.0.0.1',port});
  t.after(()=>app.close());
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const origin='http://127.0.0.1:'+port;
  await page.goto(origin+'/#fixture-bootstrap');
  assert.equal(new URL(page.url()).hash,'');
  await page.getByLabel('API Base URL').fill('https://fixture.invalid/custom');
  await page.getByLabel('API Key').fill('synthetic-key-for-browser');
  await page.getByLabel('Model ID').fill('fixture-model');
  const json=page.getByRole('button',{name:'測試非流式'});
  const sse=page.getByRole('button',{name:'測試 SSE'});
  assert.equal(await sse.isDisabled(),true);
  await json.click();
  assert.equal(calls.length,0);
  await page.getByRole('checkbox').check();
  await json.click();
  await page.getByText('已收到模型回覆。').waitFor();
  assert.equal(await page.locator('#metadata dd').nth(1).textContent(),'json');
  await page.getByRole('checkbox').check();
  await sse.click();
  await page.getByText('已收到模型回覆。').waitFor();
  assert.deepEqual(calls,[false,true].map(stream=>({url:'https://fixture.invalid/custom/chat/completions',stream,model:'fixture-model'})));
  assert.equal(await page.locator('#reply').textContent(),'OK');
  assert.equal(await page.locator('#metadata dd').nth(1).textContent(),'sse');
  assert.equal(await sse.isDisabled(),true);
  assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length+(document.cookie?1:0)),0);
  await page.reload();
  assert.equal(await page.getByLabel('API Key').inputValue(),'');
  assert.equal(await json.isDisabled(),true);
  assert.deepEqual(errors,[]);
});
