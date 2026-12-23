import test from 'node:test';
import assert from 'node:assert/strict';
import {zipSync,strToU8} from 'fflate';
import {parsePackage,invokePackage,packageOrigins} from '../src/core/plugin-package.ts';

const utf=value=>strToU8(typeof value==='string'?value:JSON.stringify(value));
const zip=(files,level=6)=>Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([key,value])=>[key,utf(value)])),{level}));
const offline=async()=>assert.fail('A local tool must not send a request');
const greet={name:'hello',description:{zh:'问好',en:'Greet a guest.'},parameters:[
  {name:'guest',description:{zh:'访客',en:'Guest name.'},type:'string',required:true}
]};
function bundle(code,tools=[greet],extra={}){
  const manifest={schema_version:1,toolpkg_id:'org.example.fixture',version:'1.2.3',main:'main.js',
    display_name:{zh:'例子',en:'Example'},description:{zh:'工具示例',en:'An example.'},
    subpackages:[{id:'sample',entry:'packages/demo.js'}],...extra};
  return zip({'manifest.json':manifest,'main.js':'throw Error("The package entry point may not run.");',
    'packages/demo.js':'/* METADATA '+JSON.stringify({name:'sample',tools})+' */\n'+code});
}

test('plain JSON and stored or deflated ZIP manifests keep local tools offline',async()=>{
  const manifest={name:'Sample',tools:[{...greet,template:'Hello, {{guest}}!'}]};
  for(const bytes of [Buffer.from(utf(manifest)),zip({'plugin.json':manifest},0),zip({'Sample/manifest.json':manifest})]){
    const parsed=parsePackage(bytes);
    const [tool]=parsed.tools;
    assert.equal(parsed.kind,'zip');
    assert.deepEqual(packageOrigins(tool),[]);
    assert.equal(await invokePackage(tool,{guest:'访客 $&  A'},offline),'Hello, 访客 $&  A!');
    assert.equal(tool.description,'Greet a guest.');
    assert.equal(tool.inputSchema.properties.guest.description,'Guest name.');
    assert.deepEqual(tool.inputSchema.required,['guest']);
  }
});
test('HTTP tools forward only arguments via the supplied connector',async()=>{
  const {tools}=parsePackage(zip({'manifest.json':{name:'Sample',tools:[
    {name:'lookup',endpoint:'https://tools.example/search?lang=en',method:'GET',inputSchema:{type:'object'}},
    {name:'save',endpoint:'https://tools.example/save',method:'POST',inputSchema:{type:'object'}}
  ]}}));
  const calls=[],request=async(...info)=>{calls.push(info);return {ok:true};};
  const args={q:'a + b&more'};
  assert.deepEqual(packageOrigins(tools[0]),['https://tools.example']);
  assert.deepEqual(await invokePackage(tools[0],args,request),{ok:true});
  assert.deepEqual(await invokePackage(tools[1],args,request),{ok:true});
  assert.deepEqual(calls,[['https://tools.example/search?lang=en&q=a+%2B+b%26more','GET'],['https://tools.example/save','POST',args]]);
});
test('Operit supports metadata, templates, arithmetic, aliases and local data, without loading host hooks',async()=>{
  const data=parsePackage(bundle([
    'async function greetUser(params){const guest=params.guest || "访客"; complete(`你好，${guest}！`);}',
    'exports.hello = greetUser;',
    'exports.total = ({cost,qty}) => ({success:true,total: Math.round(cost*qty*100)/100});',
    'exports.host = p => Tools.Native.deviceInfo(p);'
  ].join('\n'),[greet,{name:'total',parameters:[{name:'qty',type:'int'},{name:'cost',type:'number'}]},{name:'host'}]));
  assert.equal(data.kind,'toolpkg');
  assert.equal(data.name,'例子');
  assert.equal(data.version,'1.2.3');
  assert.equal(data.description,'工具示例');
  assert.deepEqual(data.tools.map(t=>t.name),['hello','total']);
  assert.ok(data.warnings.some(w=>w.includes('host')));
  const [hello,total]=JSON.parse(JSON.stringify(data.tools));
  assert.equal(await invokePackage(hello,{guest:'小树'},offline),'你好，小树！');
  assert.deepEqual(await invokePackage(total,{cost:0.7,qty:3},offline),{success:true,total:2.1});
  assert.equal(total.inputSchema.properties.qty.type,'integer');
});
test('HJSON and independent subpackage tools with matching names use separate bindings',async()=>{
  const parsed=parsePackage(zip({
    'manifest.hjson':'{\n toolpkg_id: sample\n version: 1.0.0\n subpackages: [{ "id":"a", "entry":"a.js" }, { "id":"b", "entry":"b.js" }]\n}',
    'a.js':'/* METADATA \n{\n tools: [\n {name: "x"}\n ]\n}\n */\n module.exports={x: () => 42};',
    'b.js':'/* METADATA {"tools":[{"name":"x"}]} */\n function x(){return 43;}'
  }));
  assert.deepEqual(parsed.tools.map(t=>t.name),['x','b_x']);
  assert.equal(await invokePackage(parsed.tools[0],{},offline),42);
  assert.equal(await invokePackage(parsed.tools[1],{},offline),43);
});
test('Operit static HTTPS fetch is mediated, with one GET or POST per invocation',async()=>{
  const {tools}=parsePackage(bundle([
    'exports.lookup=async p => { const response=await fetch(`https://info.example/search?term=${encodeURIComponent(p.term)}`); const data=await response.json();return data.name; };',
    'exports.save=async p => (await fetch("https://writer.example/record",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({word:p.word})})).json();'
  ].join('\n'),[{name:'lookup'},{name:'save'}]));
  const calls=[],request=async(...info)=>{calls.push(info);return {name:'sample'};};
  assert.deepEqual(tools.map(packageOrigins),[['https://info.example'],['https://writer.example']]);
  assert.equal(await invokePackage(tools[0],{term:'a+ b'},request),'sample');
  assert.deepEqual(await invokePackage(tools[1],{word:'abc'},request),{name:'sample'});
  assert.deepEqual(calls,[['https://info.example/search?term=a%2B%20b','GET',undefined],['https://writer.example/record','POST',{word:'abc'}]]);
});
test('unsupported host APIs, unknown calls, dynamic origins, missing scripts and malformed archives fail closed',()=>{
  for(const source of [
    'exports.hello=p=>Tools.System.time(p);',
    'exports.hello=async p=>fetch(p.url);',
    'exports.hello=p=>p.compute();',
    'exports.hello=p=>{for(const item of p.items)complete(item);};'
  ])assert.throws(()=>parsePackage(bundle(source)),/plugin_unsupported/);
  assert.throws(()=>parsePackage(zip({'manifest.json':{toolpkg_id:'sample',subpackages:[{id:'x',entry:'missing.js'}]}})),/plugin_invalid/);
  assert.throws(()=>parsePackage(zip({'manifest.json':{},'../invalid':{}})),/plugin_invalid/);
  assert.throws(()=>parsePackage(zip({'manifest.json':{},'MANIFEST.json':{}})),/plugin_invalid/);
  const broken=bundle('exports.hello=p=>p.guest;');
  assert.throws(()=>parsePackage(broken.subarray(0,-2)),/plugin_invalid/);
  broken[14]^=1;
  assert.throws(()=>parsePackage(broken),/plugin_invalid/);
  assert.throws(()=>parsePackage(Buffer.alloc(8*1024*1024+1)),/plugin_limit/);
});

test('Operit package modules can expose a pure implementation through a completion wrapper',async()=>{
  const parsed=parsePackage(bundle([
    'const Example=(function(){',
    'async function wrap(fn,args){try{const result=await fn(args);complete(result);}catch(err){complete({success:false});}}',
    'async function hello(params){const {guest}=params;return {success:true,text:guest.trim().toUpperCase()};}',
    'return {hello:(params)=>wrap(hello,params)};})();',
    'exports.hello=Example.hello;'
  ].join('\n')));
  assert.deepEqual(await invokePackage(parsed.tools[0],{guest:' Test '},offline),{success:true,text:'TEST'});
});
test('static URL variables can build a query, not an origin',async()=>{
  const parsed=parsePackage(bundle('function hello(p){const target="https://info.example/path?q="+encodeURIComponent(p.guest); return fetch(target);}'));
  assert.equal(await invokePackage(parsed.tools[0],{guest:'a+b'},async url=>url),'https://info.example/path?q=a%2Bb');
  assert.throws(()=>parsePackage(bundle('function hello(p){const target="https://"+p.guest;return fetch(target);}')),/plugin_unsupported/);
});
test('unsupported archives and repeated output growth have bounded costs',async()=>{
  const doubling=Array.from({length:18},(_,i)=>'const n'+(i+1)+'=[n'+i+',n'+i+'];').join('');
  const {tools}=parsePackage(bundle('function hello(params){const n0=params.guest;'+doubling+'return n18;}'));
  await assert.rejects(invokePackage(tools[0],{guest:'test'},offline),/plugin_limit/);
  const declared=zip({'manifest.json':{name:'Limit',tools:[]}});
  declared.writeUInt32LE(33*1024*1024,declared.indexOf(Buffer.from([0x50,0x4b,1,2]))+24);
  assert.throws(()=>parsePackage(declared),/plugin_limit/);
});
test('tool and parameter metadata retain non-English text when English is unavailable',()=>{
  const tool={name:'hello',description:{zh:'问好'},parameters:[{name:'guest',description:'访客'}]};
  const {tools}=parsePackage(bundle('exports.hello=p=>p.guest;',[tool]));
  assert.equal(tools[0].description,'问好');
  assert.equal(tools[0].inputSchema.properties.guest.description,'访客');
});
test('package URLs omit credentials at import and before dispatch',async()=>{
  const manifest=(endpoint)=>Buffer.from(utf({name:'Probe',tools:[{name:'find',endpoint,method:'GET'}]}));
  for(const url of ['https://user:pass@info.example/','https://info.example/?token=test',
    'https://info.example/?API%5FKEY=test','https://info.example/?x-amz-signature=test']){
    assert.throws(()=>parsePackage(manifest(url)),/plugin_invalid/);
    assert.throws(()=>parsePackage(bundle('exports.hello=p=>fetch('+JSON.stringify(url)+');')),/plugin_unsupported/);
  }
  const parsed=parsePackage(manifest('https://info.example/?lang=zh'));
  await assert.rejects(invokePackage(parsed.tools[0],{access_token:'sample'},offline),/plugin_invalid/);
  const script=parsePackage(bundle('exports.hello=p=>fetch(`https://info.example/?q=${p.guest}`);'));
  await assert.rejects(invokePackage(script.tools[0],{guest:'a&apiKey=sample'},offline),/plugin_invalid/);
});
test('Operit starter structure allows a bounded constant delay without any host API',async()=>{
  const example=ms=>bundle([
    'const Demo=(function(){',
    'async function wrap(fn,p){try{const data=await fn(p);complete(data);}catch(error){complete({error:true});}}',
    'async function hello(p){const text=`Greetings, ${p.guest}`;await Tools.System.sleep('+ms+');return {text};}',
    'return {hello:p=>wrap(hello,p)};})();',
    'exports.hello=Demo.hello;'
  ].join('\n'));
  const {tools}=parsePackage(example(500));
  assert.deepEqual(await invokePackage(tools[0],{guest:'Snow'},offline),{text:'Greetings, Snow'});
  assert.throws(()=>parsePackage(example(501)),/plugin_unsupported/);
  assert.throws(()=>parsePackage(example('p.guest')),/plugin_unsupported/);
});
