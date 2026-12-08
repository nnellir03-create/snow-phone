import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync,backup} from 'node:sqlite';
import {test} from 'node:test';
import {createB2} from '../dist/b2/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';

const prefix='/api/v1/b2',port=18772,origin='http://127.0.0.1:'+port;
const bootstrap='synthetic_bootstrap_for_b2_tests_123456789';
const one='synthetic-first-key',two='synthetic-second-key';
const baseA='https://first.invalid/custom/',baseB='https://second.invalid/other/';
const data=(base,key,model)=>({label:'Profile '+model,base,key,model,protocol:'openai-compatible',parameters:{temperature:0,tokens:123}});
async function harness(filename,transport){
  const app=createB2({repository:new ConfigRepository(filename),port,bootstrap,transport,approveAddress:async()=>{}});
  const request=(method,path,payload,headers={})=>app.inject({method,url:prefix+path,payload,
    headers:{host:'127.0.0.1:'+port,origin,...headers}});
  const unauth=await request('GET','/settings');
  assert.equal(unauth.statusCode,401);
  const auth=await request('POST','/session',undefined,{authorization:'Bearer '+bootstrap});
  assert.equal(auth.statusCode,200);
  const cookie=auth.headers['set-cookie'].split(';')[0];
  assert.match(cookie,/^nellie_b2_session=/);
  const invoke=(method,path,payload)=>request(method,path,payload,{cookie,'x-snow-csrf':auth.json().csrf});
  return {app,request,invoke};
}
async function ok(invoke,method,path,value){
  const answer=await invoke(method,path,value);
  assert.equal(answer.statusCode,200,answer.body);
  return answer.json();
}

test('B2 persisted revision, rotation protection, snapshot routing, list failure, and no fallback',async()=>{
  const folder=mkdtempSync(join(tmpdir(),'nellie-b2-')),db=join(folder,'profiles.sqlite3');
  const outbound=[];
  const transport=async(url,request)=>{
    const body=request.body?JSON.parse(Buffer.from(request.body).toString()):undefined;
    outbound.push({url:url.href,auth:request.headers.Authorization,body});
    if(request.method==='GET')return Response.json({error:{}},{status:404});
    if(body.stream)return new Response('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
    return Response.json({choices:[{message:{content:'OK'}}]});
  };
  let h=await harness(db,transport);
  try{
    const {invoke}=h;
    assert.equal((await h.request('POST','/grants',{revision:0,mode:'json',confirmed:true})).statusCode,401);
    let state=await ok(invoke,'GET','/settings');
    assert.equal(state.activeId,null);
    assert.equal((await invoke('POST','/settings',{...data(baseA,one,'a'),revision:0})).json().error,'upstream_approval_required');
    assert.equal(outbound.length,0);
    for(const base of [baseA,baseB])state=await ok(invoke,'POST','/upstreams',{base,confirmed:true,revision:state.revision});
    state=await ok(invoke,'POST','/settings',{...data(baseA,one,'a'),revision:state.revision});
    const idA=state.id;
    state=await ok(invoke,'POST','/settings',{...data(baseB,two,'b'),revision:state.revision});
    const idB=state.id;
    state=await ok(invoke,'POST','/settings/'+idA+'/activate',{revision:state.revision});
    assert.doesNotMatch(JSON.stringify(state),/synthetic-(first|second)-key/);
    assert.equal((await invoke('PATCH','/settings/'+idA,{...data(baseB,undefined,'a'),revision:state.revision})).json().error,'new_key_required');
    state=await ok(invoke,'PATCH','/settings/'+idA,{...data(baseA,undefined,'a'),revision:state.revision});
    const {grant}=await ok(invoke,'POST','/grants',{mode:'json',confirmed:true,revision:state.revision});
    const old=state.revision;
    state=await ok(invoke,'POST','/settings/'+idB+'/activate',{revision:old});
    assert.equal((await invoke('POST','/probe',{mode:'json',revision:old,grant})).json().error,'config_changed');
    assert.equal(outbound.length,0);
    for(const id of [idA,idB]){
      state=await ok(invoke,'POST','/settings/'+id+'/activate',{revision:state.revision});
      const issue=mode=>ok(invoke,'POST','/grants',{mode,confirmed:true,revision:state.revision});
      const payload={mode:'list',revision:state.revision,...await issue('list')};
      assert.equal((await invoke('POST','/probe',payload)).statusCode,502);
      const request={mode:'json',revision:state.revision,...await issue('json')};
      assert.equal((await invoke('POST','/probe',{...request,model:'override'})).statusCode,400);
      assert.equal((await ok(invoke,'POST','/probe',request)).reply,'OK');
      assert.equal((await invoke('POST','/probe',request)).statusCode,403);
      const streamed=await invoke('POST','/probe',{mode:'sse',revision:state.revision,...await issue('sse')});
      assert.match(streamed.body,/event: done[\s\S]*"reply":"OK"/);
      const expected=id===idA?[baseA,one,'a']:[baseB,two,'b'];
      for(const record of outbound.slice(-3)){
        assert.equal(record.auth,'Bearer '+expected[1]);
        assert.equal(record.url,expected[0]+(record.body?'chat/completions':'models'));
        if(record.body)assert.equal(record.body.model,expected[2]);
        if(record.body)assert.equal(record.body.temperature,0);
        if(record.body)assert.equal(record.body.max_tokens,123);
      }
    }
    const source=new DatabaseSync(db);
    const snapshotFile=join(folder,'backup.sqlite3');
    try{await backup(source,snapshotFile);}finally{source.close();}
    const copy=new DatabaseSync(snapshotFile);
    try{
      assert.deepEqual(copy.prepare('PRAGMA integrity_check').all().map(row=>row.integrity_check),['ok']);
      assert.equal(copy.prepare('PRAGMA foreign_key_check').all().length,0);
      assert.equal(copy.prepare('PRAGMA user_version').get().user_version,1);
      assert.equal(copy.prepare('SELECT api_key FROM language_model_configs WHERE id=?').get(idB).api_key,two);
    }finally{copy.close();}
    const restored=new ConfigRepository(snapshotFile);
    try{
      assert.equal(restored.read().activeId,idB);
      assert.equal(restored.snapshot(state.revision).key,two);
    }finally{restored.close();}
    await h.app.close();
    h=await harness(db,transport);
    const restarted=await ok(h.invoke,'GET','/settings');
    assert.equal(restarted.revision,state.revision);assert.equal(restarted.activeId,idB);
    state=await ok(h.invoke,'DELETE','/settings/'+idB,{revision:restarted.revision});
    assert.equal(state.activeId,null);
    assert.equal(state.configs.length,1);
    assert.equal((await h.invoke('POST','/grants',{mode:'json',confirmed:true,revision:state.revision})).json().error,'llm_not_configured');
    assert.equal(outbound.length,6);
  }finally{await h.app.close();}
});
