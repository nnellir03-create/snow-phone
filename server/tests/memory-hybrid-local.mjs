// Explicit offline gate. Requires the pinned CPU model and the isolated OB fixture.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {memoryFixture} from './memory-15-fixture.mjs';
import {LocalEncoder} from '../dist/memory/encoder.js';
import {standardWeights} from '../dist/memory/hybrid.js';

// First 20 are seven-day excerpts. Last 20 are real OB entries. Odd rows
// are reserved for validation, separate from the even-numbered examples.
const pairs=[
  ['我家小猫团子周五打疫苗','小猫的预防针约在哪天？'],
  ['上周把书房墙面刷成了薄荷绿','工作间重新粉刷成什么颜色？'],
  ['我睡觉前喜欢听海浪的声音','我入眠时放哪种白噪音？'],
  ['骑车摔倒后右膝还贴着纱布','自行车那次跌伤的是哪一侧膝盖？'],
  ['图书馆借的三本书周六归还','借阅到期是哪天？'],
  ['我明早八点坐高铁去苏州','动车几点出发？'],
  ['奶奶给我织的围巾是酒红色','祖母亲手做的那条脖套是什么颜色？'],
  ['昨天把眼镜落在出租车后座了','我的近视镜遗失在哪里了？'],
  ['我弟弟报名参加马拉松了','家里谁要跑长跑比赛？'],
  ['阳台种的番茄终于开花了','西红柿长得怎样？'],
  ['周末想去城郊的山里搭帐篷','露营地点定在哪里了？'],
  ['我给爸爸的生日礼物是机械手表','送父亲的寿礼买了啥？'],
  ['明天带金毛去宠物医院做绝育','小狗的手术安排在哪天？'],
  ['早上六点在湖畔拍日出','清晨看太阳升起是去哪儿？'],
  ['我在小区车库的负二层停了车','汽车放在地下几楼？'],
  ['冰箱的冷冻室里还有饺子','冷柜剩了什么吃的？'],
  ['上周网购的运动鞋大了一码','新买的跑鞋合脚吗？'],
  ['我参加了周三的陶艺体验课','捏陶泥的活动在星期几？'],
  ['I misplaced my passport at the airport.','Where did I lose my travel document?'],
  ['My sister won a violin competition in May.','When did my sibling take first place in the music contest?'],
  ['我对花生过敏，吃到会起疹子','哪种坚果会引起我的皮肤反应？'],
  ['我喝拿铁从来不放糖','我通常要多甜的咖啡？'],
  ['大学时我主修建筑设计','本科读的是什么专业？'],
  ['我每周四晚上学法语','外语课程固定在星期几？'],
  ['我最喜欢的季节是秋天','一年四季我最爱哪个？'],
  ['我的钢琴老师姓郑','教我弹琴的那个人怎么称呼？'],
  ['我们第一次见面是在海边的灯塔','咱俩初次相遇的地点在哪儿？'],
  ['我最喜欢的乐器是大提琴','哪种弦乐演奏工具是我的最爱？'],
  ['我很害怕打雷','什么天气声音会让我恐惧？'],
  ['我最爱吃妈妈做的红烧排骨','母亲的拿手菜中我最中意哪一道？'],
  ['我的故乡是泉州','我老家在哪座城市？'],
  ['小时候养过一只叫豆豆的兔子','童年的长耳朵宠物叫什么名字？'],
  ['我去电影院习惯坐最后一排','看电影时我会选哪个位置？'],
  ['我最想去冰岛看极光','我的北极光旅行目的地是哪国？'],
  ['我和小林约定每年春天一起赏樱','我俩每逢春季都要去看什么花？'],
  ['我家住在地铁站东边','从轨道交通站回住所应该往哪个方向？'],
  ['我一直用左手写字','我惯用哪只手拿笔？'],
  ['我最常用的编程语言是 Python','平时写代码我用什么语言？'],
  ['I prefer aisle seats on flights.','Where do I like to sit on a plane?'],
  ['My dog is called Pepper.','What name did I give my puppy?']
];
const negatives=['你好','在吗','早安','晚安','谢谢','hello','最近怎么样','好的','今天','How is it going?',
  '冥王星的轨道周期','量子力学的历史','咖喱面包发酵要多久','公司年会节目单','我想了解恐龙灭绝',
  '云端硬盘容量','开一局象棋','怎么分辨陶瓷电容','金属熔点比较','Explain continental drift'];
const percentile=(list,p)=>Math.round([...list].sort((a,b)=>a-b)[Math.ceil(list.length*p)-1]);

test('Local E5 and OB 3.6.14 synthetic comparison in a fixed three-record budget',async t=>{
  assert.ok(process.env.SNOW_PHONE_MEMORY_MODEL_DIR);
  const root=mkdtempSync(join(tmpdir(),'hybrid-local-'));
  const runtime={root,python:process.env.SNOW_PHONE_OB_PYTHON,server:process.env.SNOW_PHONE_OB_SERVER};
  assert.ok(runtime.python&&runtime.server);
  const encoder=new LocalEncoder(resolve(process.env.SNOW_PHONE_MEMORY_MODEL_DIR));
  const {add,remember,recall,configure,db,writer,action}=memoryFixture(t,{encoder,real:runtime});
  t.after(async()=>{encoder.close();await writer.shutdown();rmSync(root,{recursive:true,force:true,maxRetries:3})});
  for(const [past] of pairs.slice(0,20))add(past,{hours:60});
  await writer.manager.run('A',randomUUID(),async ob=>{
    for(const [i,[text]] of pairs.slice(20).entries())await ob.hold(text,'Story '+i,'event',6,'synthetic'+i);
    const rows=await ob.list();
    assert.equal(rows.length,20);
    for(const row of rows)remember(row.content,{...row,domain:'event'});
  });
  const id=add('Query',{hours:0});
  const start=performance.now();
  const status=await action({action:'indexBatch',restart:true});
  assert.equal(status.ready,20);
  t.diagnostic('Cold index (ms) '+Math.round(performance.now()-start));
  const queries=[...pairs,...negatives.map(q=>[null,q])];
  const summary={};
  for(const [mode,hybrid] of Object.entries({original:{...standardWeights,enabled:false},
    semantic:{...standardWeights,lexical:0,tags:0,links:0},mixed:standardWeights})){
    configure({hybrid,budget:3000,count:3});
    const score={mid:0,long:0,heldOut:0,negative:0,misses:[],falseHits:[]};
    const times=[];
    let timeouts=0;
    for(const [i,[expected,text]] of queries.entries()){
      db.prepare("UPDATE messages SET payload=json_set(payload,'$.text',?) WHERE id=?").run(text,id);
      const start=performance.now();
      const result=await recall(text,{current:id});
      result.verify();
      times.push(performance.now()-start);
      if(times.at(-1)>=1800)timeouts++;
      assert.ok(result.context.tokens.memory<=3000);
      if(expected){
        if(result.text.includes(expected)){score[i<20?'mid':'long']++;if(i%2)score.heldOut++;}
        else score.misses.push(i);
      }else if(result.text){score.negative++;score.falseHits.push(i-40);}
    }
    summary[mode]={...score,p50:percentile(times,0.5),p95:percentile(times,0.95),timeouts};
    t.diagnostic(JSON.stringify({mode,...summary[mode]}));
  }
  const {original,mixed}=summary;
  assert.ok(mixed.mid>original.mid&&mixed.long>original.long);
  assert.ok(mixed.heldOut>original.heldOut);
  assert.ok(mixed.negative<=original.negative);
});

test('A busy week falls back to lexical evidence at the shared deadline',async t=>{
  const encoder=new LocalEncoder(resolve(process.env.SNOW_PHONE_MEMORY_MODEL_DIR));
  t.after(()=>encoder.close());
  const {add,recall}=memoryFixture(t,{encoder});
  await encoder.encode(['query: sample'],AbortSignal.timeout(12000));
  for(let i=0;i<900;i++)add('Library shelf '+i+' holds a map of the northern coast and its islands.',{hours:1+(i%165)});
  add('海风书店的自习座位预订到周三。');
  const start=performance.now();
  const result=await recall('海风书店的自习座位');
  const elapsed=Math.round(performance.now()-start);
  t.diagnostic('901 recent messages, wall time (ms) '+elapsed);
  assert.match(result.text,/预订到周三/);
  result.verify();
});
