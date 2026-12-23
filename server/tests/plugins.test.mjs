import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import Fastify from 'fastify';
import {zipSync,strToU8} from 'fflate';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {PluginService} from '../dist/core/plugins.js';
import {pluginSchema} from '../dist/core/plugin-input.js';
import {publishRecovery,openAuthority} from '../dist/business/authority.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {accountArchives} from '../dist/core/account-archives.js';
import {initialize} from '../../scripts/init-business.mjs';

const alive=()=>true;
const schema={type:'object',properties:{city:{type:'string',description:'Synthetic third-party text',maxLength:20}},required:['city']};
const sample={name:'Test',tools:[{name:'hello',template:'Hello {{city}}',inputSchema:schema}]};
const file=manifest=>({action:'preview',filename:'test.zip',
  // The duplicate check compares archive bytes, including the ZIP timestamp.
  base64:Buffer.from(zipSync({'manifest.json':strToU8(JSON.stringify(manifest))},{mtime:Date.UTC(2025,0,1)})).toString('base64')});
function setup(repo,link={}){
  const grants=repo.appGrants(true);
  const db=repo.enablePlugins();
  repo.transaction(()=>db.exec('INSERT INTO profiles VALUES(\'char\',\'a\',0,1,\'{}\'),(\'char\',\'b\',1,1,\'{}\');'+
    "INSERT OR REPLACE INTO app_records(domain,id,ordinal,revision,payload) VALUES('remaining-app','settings',0,1,'{\"behavior4\":true}')"));
  const service=new PluginService(repo,link);
  const manage=(input,session='owner')=>service.manage(input,session,alive);
  const grant=(id,role='a',allowed=true)=>manage({action:'grant',id,role,allowed});
  const install=async preview=>{
    const {ticket,plugin}=await manage(preview);
    await manage({action:'install',ticket});
    return plugin.id;
  };
  return {service,manage,install,grant,grants};
}
function fixture(t,link){
  const repo=new ProfileRepository(':memory:');
  t.after(()=>repo.close());
  return setup(repo,link);
}
test('preview receipts stay in one session and account, disabled grants never reactivate',async t=>{
  const {service,manage,grant,grants}=fixture(t);
  const peer=fixture(t);
  const {ticket,plugin:{id}}=await manage(file(sample));
  const install={action:'install',ticket};
  await assert.rejects(manage(install,'other'),/plugin_expired/);
  await assert.rejects(peer.manage(install),/plugin_expired/);
  assert.deepEqual((await manage(install)).plugins[0].roles,[]);
  await assert.rejects(manage(install),/plugin_expired/);
  await assert.rejects(manage(file(sample)),/plugin_duplicate/);
  await assert.rejects(grant(id,'missing'),/plugin_missing/);
  assert.deepEqual(service.tools('a'),[]);
  await grant(id);
  const [tool]=service.tools('a');
  assert.equal(tool.readOnly,true);
  assert.equal(await tool.invoke({city:'杭州'},new AbortController().signal),'Hello 杭州');
  assert.deepEqual(peer.service.tools('a'),[]);
  assert.deepEqual(service.tools('b'),[]);
  await grant(id,'b');
  grants.remove('a');
  assert.equal(tool.current(),false);
  assert.equal(service.tools('b').length,1);
  await grant(id);
  assert.equal(tool.current(),false);
  await assert.rejects(tool.invoke({city:'杭州'},new AbortController().signal),/plugin_denied/);
  await manage({action:'enable',id,enabled:false});
  await assert.rejects(grant(id),/plugin_global_disabled/);
  assert.deepEqual((await manage({action:'enable',id,enabled:true})).plugins[0].roles,[]);
  await grant(id);
  grants.remove();
  assert.deepEqual(service.tools('a'),[]);
  assert.deepEqual((await manage({action:'remove',id})).plugins,[]);
});
test('MCP paginates, handles a still-open SSE response, checks the selected tool again and isolates sessions',async t=>{
  const attempts=[],approved=[];
  let revision='First',session=0,closed=0;
  const {manage,service,grant}=fixture(t,{
    approveAddress:async url=>approved.push(url.href),
    transport:async(url,req)=>{
      const {id,params,method}=JSON.parse(req.body);
      attempts.push({id,params,method,headers:req.headers,mcp:req.mcp,allowed:req.beforeSend(),path:url.href});
      const reply=result=>Response.json({jsonrpc:'2.0',id,result});
      if(method==='initialize'){
        const response=reply({protocolVersion:'2025-06-18',serverInfo:{name:'Example',version:'1'},capabilities:{tools:{}}});
        response.headers.set('mcp-session-id','session-'+(++session));
        return response;
      }
      if(method==='notifications/initialized')return new Response(null,{status:202});
      if(method==='tools/list')return reply(params.cursor?
        {tools:[{name:'unsupported',inputSchema:{type:'object',oneOf:[]}}]}:
        {tools:[{name:'lookup',description:revision,inputSchema:schema}],nextCursor:'page-2'});
      const text=JSON.stringify({jsonrpc:'2.0',id,result:{structuredContent:{city:params.arguments.city}}});
      const stream=new ReadableStream({
        start(controller){
          const bytes=Buffer.from(': ping\n\ndata: {"jsonrpc":"2.0","method":"progress"}\n\ndata: '+text+'\r\n\r\n');
          controller.enqueue(bytes.subarray(0,-9));controller.enqueue(bytes.subarray(-9));
        },cancel(){closed++}
      });
      return new Response(stream,{headers:{'content-type':'text/event-stream; charset=utf-8'}});
    }
  });
  const url='https://tools.example/mcp';
  const {ticket,plugin}=await manage({action:'preview',url});
  assert.equal(plugin.tools.length,1);
  assert.equal(plugin.warnings.length,1);
  assert.deepEqual(plugin.origins,['https://tools.example']);
  assert.ok(!JSON.stringify(plugin).includes('session-1'));
  await manage({action:'install',ticket});
  await grant(plugin.id);
  const [tool]=service.tools('a'),signal=new AbortController().signal;
  assert.equal(tool.readOnly,false);
  assert.equal(tool.inputSchema.properties.city.description,undefined);
  await assert.rejects(tool.invoke({city:'杭州',extra:1},signal),/plugin_denied/);
  assert.equal(attempts.length,4);
  assert.deepEqual(await tool.invoke({city:'杭州'},signal),{city:'杭州'});
  assert.equal(closed,1);
  revision='Changed';
  await assert.rejects(tool.invoke({city:'杭州'},signal),/plugin_unsupported/);
  assert.deepEqual(attempts.filter(x=>x.method==='tools/call').map(x=>x.params),[{name:'lookup',arguments:{city:'杭州'}}]);
  assert.equal(approved.length,attempts.length);
  assert.ok(approved.every(x=>x==='https://tools.example/'));
  let init=0;
  for(const request of attempts){
    const {headers,method}=request;
    assert.ok(request.allowed&&request.mcp&&request.path===url);
    assert.ok(Object.keys(headers).every(k=>['Accept','Content-Type','MCP-Protocol-Version','Mcp-Session-Id'].includes(k)));
    if(method==='initialize'){
      init++;
      assert.equal(headers['Mcp-Session-Id'],undefined);
    }else{
      assert.equal(headers['MCP-Protocol-Version'],'2025-06-18');
      assert.equal(headers['Mcp-Session-Id'],'session-'+init);
    }
    if(method==='notifications/initialized')assert.equal(request.id,undefined);
  }
  assert.equal(init,3);
});
test('online packages use GET, display call origins, validate arguments and stop between approval and dispatch',async t=>{
  const requests=[];
  const pkg={name:'Web',tools:['GET','POST'].map(method=>({name:method,method,inputSchema:schema,endpoint:'https://lookup.example/find'}))};
  let suspend=false;
  const gate=Promise.withResolvers(),started=Promise.withResolvers();
  const {service,manage,install,grant}=fixture(t,{
    approveAddress:async()=>{if(suspend){started.resolve();await gate.promise;}},
    transport:async(url,req)=>{
      requests.push([url.href,req.method,req.body&&JSON.parse(req.body)]);
      if(url.pathname==='/package.json')return Response.json(pkg);
      if(url.pathname==='/demo.zip')return new Response(Buffer.from(file(sample).base64,'base64'));
      return Response.json({ok:true});
    }
  });
  const id=await install({action:'preview',url:'https://packages.example/package.json'});
  assert.deepEqual((await manage({action:'list'})).plugins[0].origins,['https://lookup.example']);
  await grant(id);
  const [get,post]=service.tools('a'),args={city:'A & B'},signal=new AbortController().signal;
  assert.deepEqual(await get.invoke(args,signal),{ok:true});
  assert.deepEqual(await post.invoke(args,signal),{ok:true});
  await install({action:'preview',url:'https://packages.example/demo.zip'});
  suspend=true;
  const pending=get.invoke(args,signal);
  await started.promise;
  await grant(id,'a',false);
  await grant(id);
  gate.resolve();
  await assert.rejects(pending,/plugin_network/);
  assert.deepEqual(requests,[
    ['https://packages.example/package.json','GET',undefined],
    ['https://lookup.example/find?city=A+%26+B','GET',undefined],
    ['https://lookup.example/find','POST',args],
    ['https://packages.example/demo.zip','GET',undefined]
  ]);
});
test('invalid sources, denied destinations, oversized catalogs and unsupported fields fail closed',async t=>{
  let checked=0;
  const {service,manage,install,grant}=fixture(t,{approveAddress:async()=>{checked++;throw Error('denied');}});
  for(const url of ['http://tools.example/mcp','https://user@tools.example/','https://127.0.0.1/mcp','https://tools.example/?a=1'])
    await assert.rejects(manage({action:'preview',url}),/plugin_invalid/);
  assert.equal(checked,0);
  await assert.rejects(manage({action:'preview',url:'https://tools.example/mcp'}),/plugin_network/);
  assert.equal(checked,1);
  await assert.rejects(manage({...file(sample),base64:'QQ=='}),/plugin_invalid/);
  const first=await install(file({name:'Big',tools:Array.from({length:32},(_,i)=>({name:'test'+i,template:'ok'}))}));
  await grant(first);
  const second=await install(file(sample));
  await assert.rejects(grant(second),/plugin_limit/);
  assert.equal(service.tools('a').length,32);
  assert.deepEqual((await manage({action:'list'})).plugins.find(p=>p.id===second).roles,[]);
  const input=pluginSchema({type:'object',required:['items'],properties:{items:{type:'array',minItems:1,
    items:{type:'integer',minimum:1,maximum:10}}}});
  assert.equal(input.validateArguments({items:[3]}),true);
  for(const items of [[],[0],[3.5],[11],['3']])assert.equal(input.validateArguments({items}),false);
  assert.throws(()=>pluginSchema({type:'object',properties:{constructor:{type:'string'}}}),/plugin_unsupported/);
});
test('recovery keeps grants, a cross-account archive disables installed tools, reset removes them',async t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'snow-plugins-')));
  const source=randomUUID(),target=randomUUID(),origin='https://phone.example';
  const app=Fastify();
  t.after(async()=>{await app.close();rmSync(root,{recursive:true,force:true});});
  const ids=new Map();
  const transfer=accountArchives(root,origin,app,{
    identify:r=>r.headers['x-sp-account'],replaced:id=>ids.get(id),replace:(id,stamp)=>ids.set(id,stamp)
  },async(id,work)=>{await work();return true;});
  await transfer.ready;
  const open=id=>openAuthority(join(root,id,'business'));
  for(const id of [source,target]){
    const business=join(root,id,'business');
    mkdirSync(business,{recursive:true});
    await initialize(business);
    new ConfigRepository(join(root,id,'models.sqlite3'),true).close();
  }
  const state=await open(source);
  const dir=join(root,source,'business',state.generation);
  const {install,grant}=setup(state.repo);
  const id=await install(file(sample));
  await grant(id);
  const final=state.repo.watermark();
  state.repo.close();
  await publishRecovery(join(root,'replay'),join(dir,'baseline'),join(dir,'history.sqlite3'),join(dir,'recovery-media'),final);
  const restored=await openAuthority(join(root,'replay'));
  try{assert.equal(new PluginService(restored.repo,{}).tools('a').length,1);}finally{restored.repo.close();}
  async function call(account,action,payload=Buffer.alloc(0)){
    const current=await open(account);current.repo.close();
    const {token}=transfer.ticket(account,current.generation,{action});
    const response=await app.inject({url:'/api/accounts/data/transfer',method:'POST',payload,
      headers:{'x-sp-transfer':token,'content-type':'application/octet-stream','x-sp-account':account,host:'phone.example',origin}});
    assert.equal(response.statusCode,200);
    return response.rawPayload;
  }
  const list=async account=>{
    const {repo}=await open(account);
    try{return (await new PluginService(repo,{}).manage({action:'list'},'owner',alive)).plugins;}
    finally{repo.close();}
  };
  await call(target,'import',await call(source,'export'));
  const [imported]=await list(target);
  assert.equal(imported.name,'Test');
  assert.equal(imported.enabled,false);
  assert.deepEqual(imported.roles,[]);
  assert.deepEqual((await list(source))[0].roles,['a']);
  await call(target,'reset');
  assert.deepEqual(await list(target),[]);
});
