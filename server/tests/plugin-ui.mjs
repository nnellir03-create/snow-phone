import assert from 'node:assert/strict';
import {strToU8,zipSync} from 'fflate';

const greeting={
  name:'Greetings',version:'1.0',description:'Synthetic greeting package.',
  tools:[{name:'hello',description:'Greet someone.',template:'Hello, {{name}}!',
    inputSchema:{type:'object',properties:{name:{type:'string'}},required:['name'],additionalProperties:false}}]
};
const operit={
  schema_version:1,toolpkg_id:'com.example.greet',display_name:{zh:'招呼助手',en:'Greetings'},version:'1.0.0',
  main:'main.js',subpackages:[{id:'greet',entry:'packages/greet.js'}]
};
const meta={name:'greet',tools:[{name:'hello',description:{zh:'问好',en:'Greet someone.'},parameters:[
  {name:'name',type:'string',required:true}]}]};
function pack(name,manifest,scripts={}){
  const files={'manifest.json':strToU8(JSON.stringify(manifest))};
  for(const [path,text] of Object.entries(scripts))files[path]=strToU8(text);
  return {name,mimeType:'application/zip',buffer:Buffer.from(zipSync(files))};
}

// Use the two persisted fixture characters. Only the public MCP preview is simulated.
export async function pluginChecks(page,id,peer){
  const endpoint='**/api/v1/business/plugins';
  const requests=[];
  const mock=async route=>{
    const req=route.request(),body=req.postDataJSON();
    const headers=await req.allHeaders();
    requests.push({action:body.action,role:body.role,device:!!headers['x-sp-device']});
    if(body.action!=='preview'||!body.url)return route.fallback();
    return route.fulfill({json:{ticket:'preview-only',plugin:{
      kind:'mcp',source:body.url,origins:['https://plugins.example'],id:'greeting',version:'1',
      name:'<button>Mock</button>',description:'<em>Example</em>',enabled:true,roles:[],
      tools:[{name:'hello',description:'Greet someone.'}],warnings:['<svg>Unsupported</svg>']
    }}});
  };
  await page.route(endpoint,mock);
  const find=selector=>page.locator(selector);
  const dialog=find('.sp-dialog[open]');
  const close=()=>dialog.locator('[data-hub-close]').click();
  const first=dialog.locator('[data-plugin-role="0"]');
  const allow=async()=>{
    await first.click();
    await dialog.locator('[data-plugin-confirm]').click();
    await dialog.locator('[data-plugin-role="0"][aria-pressed=true]').waitFor();
    assert.equal(await dialog.locator('[data-plugin-role="1"]').getAttribute('aria-pressed'),'false');
  };
  const read=()=>page.evaluate(()=>globalThis.SnowPhoneModelClient.plugins({action:'list'}));
  const flag=await page.evaluate(()=>globalThis.testPage.state.settings.behavior4);
  const setFlag=value=>page.evaluate(async value=>{
    const {state,save}=globalThis.testPage;
    if(value===undefined)delete state.settings.behavior4;else state.settings.behavior4=value;
    return save();
  },value);
  const uninstall=async()=>{
    await dialog.locator('[data-plugin-remove]').click();
    await dialog.locator('[data-plugin-confirm]').click();
    await dialog.waitFor({state:'detached'});
    await find('.sp-plugin-empty').waitFor();
    assert.deepEqual((await read()).plugins,[]);
  };
  const install=async file=>{
    await find('[data-plugin-file]').setInputFiles(file);
    await dialog.locator('[data-plugin-install]').waitFor();
    assert.match(await dialog.locator('details').innerText(),/hello/i);
    assert.deepEqual((await read()).plugins,[]);
    await dialog.locator('[data-plugin-install]').click();
    await first.waitFor();
    assert.equal(await first.getAttribute('aria-pressed'),'false');
    const {plugins}=await read();
    assert.equal(plugins.length,1);
    assert.equal(plugins[0].enabled,true);
    assert.deepEqual(plugins[0].roles,[]);
  };
  try{
    assert.deepEqual(await page.evaluate(()=>globalThis.testPage.state.roles.map(r=>r.id)),[id,peer]);
    await page.getByText(/^(设置|Settings)$/).first().click();
    await find('[data-settings-menu]').click();
    await find('[data-hub-page=plugins]').click();
    await find('.sp-plugin-empty').waitFor();
    await page.emulateMedia({colorScheme:'dark'});
    await page.setViewportSize({width:320,height:568});
    assert.ok(await find('#view').evaluate(node=>node.scrollWidth<=node.clientWidth+1));
    await find('[data-plugin-online]').click();
    for(const url of ['http://plugins.example/mcp','https://plugins.example/mcp?test=value']){
      await dialog.locator('input').fill(url);
      await dialog.locator('[type=submit]').click();
      await dialog.locator('[role=alert]').waitFor();
      assert.equal(requests.some(r=>r.action==='preview'),false);
    }
    await dialog.locator('input').fill('https://plugins.example/mcp');
    await dialog.locator('[type=submit]').click();
    await dialog.locator('[data-plugin-install]').waitFor();
    assert.match(await dialog.innerText(),/https:\/\/plugins\.example/);
    assert.match(await dialog.innerText(),/外部服务|external services/);
    assert.match(await dialog.innerText(),/<button>Mock<\/button>/);
    assert.equal(await dialog.locator('.sp-plugin-info button,.sp-plugin-info em,.sp-plugin-info svg').count(),0);
    assert.ok(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
    await close();
    assert.equal(requests.some(r=>r.action==='install'),false);
    await page.emulateMedia({colorScheme:'light'});
    await page.setViewportSize({width:390,height:844});
    await install(pack('greeting.zip',greeting));
    if(!flag){
      assert.equal(await first.isDisabled(),true);
      await close();
      assert.equal(await setFlag(true),true);
      await find('.sp-plugins [data-hub-reload]').click();
      await find('[data-plugin-manage]').click();
    }
    await first.click();
    await dialog.locator('[data-plugin-cancel]').click();
    assert.deepEqual((await read()).plugins[0].roles,[]);
    await allow();
    assert.deepEqual((await read()).plugins[0].roles,[id]);
    await first.click();
    await dialog.locator('[data-plugin-role="0"][aria-pressed=false]').waitFor();
    assert.deepEqual((await read()).plugins[0].roles,[]);
    await allow();
    await dialog.locator('[data-plugin-enable]').click();
    await dialog.locator('[data-plugin-confirm]').click();
    await dialog.locator('[data-plugin-role="0"]:disabled').waitFor();
    const disabled=(await read()).plugins[0];
    assert.equal(disabled.enabled,false);
    assert.deepEqual(disabled.roles,[]);
    await dialog.locator('[data-plugin-enable]').click();
    await dialog.locator('[data-plugin-role="0"]:enabled').waitFor();
    assert.deepEqual((await read()).plugins[0].roles,[]);
    await uninstall();
    await install(pack('greeting.toolpkg',operit,{
      'main.js':'',
      'packages/greet.js':'/* METADATA '+JSON.stringify(meta)+' */ async function hello(params){complete("Hello, "+params.name+"!");} exports.hello=hello;'
    }));
    await uninstall();
    assert.equal(requests.some(r=>r.device),false);
    assert.ok(requests.filter(r=>r.action==='grant').every(r=>r.role===id));
    await find('.sp-top [data-action=back]').click();
    await find('.page-heading .back-key').click();
  }finally{
    await page.unroute(endpoint,mock);
    if(!flag)assert.equal(await setFlag(flag),true);
  }
}
