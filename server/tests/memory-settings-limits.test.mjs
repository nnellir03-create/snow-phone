import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {runInNewContext} from 'node:vm';

const source=['settings','account','preview'].map(name=>readFileSync(new URL('../../frontend/memory-'+name+'.js',import.meta.url),'utf8')).join('\n');
const createPreview=runInNewContext(source+'\ncreateMemoryPreview',{
  SnowPhoneModelClient:{memoryEnabled:true},AbortController,clearTimeout,
  createMemoryBinding:()=>({selectMemoryRole(){},binding:async role=>({role})}),
  createMemoryNetwork:()=>({mountNetwork(){}}),createMemoryCatalog:()=>({}),createMemoryLetters:()=>({})
});
async function screen(locale,count,logs=[]){
  const stack=[],writes=[],events={},route={page:'memory',roleId:'synthetic'};
  const operations=[];
  const initial={read:true,organize:true,interval:20,idle:10,count,retrieve:true,write:false,review:true,budget:1417,retry:true,advancedQueries:true};
  const ui=createPreview({
    route,systemLocale:()=>locale,headingAction:()=>'',render(){},openPage(){},conversation:()=>[],
    view:{addEventListener:(name,fn)=>{events[name]=fn},querySelectorAll:()=>[]},
    memoryHistory:{push:p=>stack.push(p),parent:()=>stack.at(-1)},
    navigateBack(){
      const memoryScreen=stack.pop();
      if(memoryScreen.key==='memory')route.page='chat';
      else ui.restore({page:'memory',memoryScreen});
    },
    modelClient:()=>({memoryRequest:async(_path,{operation})=>{
      operations.push(structuredClone(operation));
      if(operation.action==='settings')writes.push(structuredClone(operation.value));
      return {online:true,items:[],logs,settings:writes.at(-1)??initial};
    }})
  });
  ui.open(logs.length?'organizer':'preferences');
  ui.mount();
  await setImmediate();
  const input=(memField,value)=>events.input({target:{closest:()=>true,hasAttribute:()=>false,
    tagName:memField==='count'?'SELECT':'INPUT',type:memField==='budget'?'number':'select-one',dataset:{memField},value:String(value)}});
  return {html:ui.pageHTML,click:mem=>ui.click({dataset:{mem}}),input,initial,writes,operations};
}

test('The organizer splits only the selected failed job and never dispatches a retry on its own',async()=>{
  const f=await screen('zh',4,[
    {type:'failed',time:1,count:1,job:'single'},
    {type:'failed',time:2,count:8,job:'batch',canSplit:true}
  ]);
  const html=f.html();
  assert.doesNotMatch(html,/splitFailed:0/);
  assert.match(html,/splitFailed:1/);
  assert.match(html,/拆小批次/);
  assert.deepEqual(f.operations,[{action:'view'}]);
  await f.click('splitFailed:1');
  assert.deepEqual(f.operations.slice(1),[{action:'splitFailed',job:'batch'}]);
});

for(const [locale,current] of [['zh',4],['en',9]]){
  test('The '+locale+' memory settings offer the entire per-turn range and retain the saved selection',async()=>{
    const f=await screen(locale,current);
    const options=f.html().match(/<select data-mem-field="count">(.+?)<\/select>/)[1];
    assert.deepEqual([...options.matchAll(/<option value="(\d+)"/g)].map(m=>Number(m[1])),[1,2,3,4,5,6,7,8,9,10]);
    assert.match(options,new RegExp('value="'+current+'" selected'));
    assert.match(f.html(),locale==='zh'?/共享|共用/:/share/i);
    assert.match(f.html(),/1417/);
    assert.equal(f.writes.length,0);
  });
}

test('Saving the advanced byte budget and then the count preserves both and keeps review enabled',async()=>{
  const f=await screen('zh',4);
  f.html();
  f.input('count',10);
  await f.click('advanced');
  assert.match(f.html(),/data-mem-field="budget" value="1417"/);
  f.input('budget',8000);
  await f.click('apply');
  assert.deepEqual(f.writes,[{...f.initial,budget:8000}]);
  assert.match(f.html(),/value="10" selected>10<\/option>/);
  assert.match(f.html(),/8000/);
  await f.click('apply');
  assert.deepEqual(f.writes[1],{...f.initial,count:10,budget:8000});
});
