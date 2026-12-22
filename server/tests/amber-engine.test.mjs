import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  configSchema,defaultConfig as defaults,defaultRules,defaultTones,gameActionSchema,
  play,publicGame,resolveDrink,sober,stage,
} from '../dist/business/amber-engine.js';

const start=1780000000000,minute=60000;
const fresh=()=>({level:0,at:start});
const first=()=>0,last=n=>n-1;
const sequence=(...indices)=>n=>{
  const value=indices.shift()??0;
  assert.ok(value>=0&&value<n);
  return value;
};

test('bar configuration preserves Unicode and whitespace and validates whole or partial menu changes',()=>{
  assert.deepEqual(configSchema.parse(defaults),defaults);
  assert.equal(Object.keys(defaults).filter(k=>k.startsWith('drink')).length,21);
  const rules='  🍂   règles / 原文\n  ',tone1=' 橘色, shade\t青 ',truth=' A,  B \r\n## 亲密\r\n橘子 ';
  assert.deepEqual(configSchema.partial().parse({rules,tone1,truth}),{rules,tone1,truth});
  assert.deepEqual(configSchema.parse({...defaults,rules,tone1,truth}),{...defaults,rules,tone1,truth});
  assert.equal(defaultTones.length,6);
  for(const instruction of [defaultRules,...defaultTones]){
    assert.match(instruction,/[a-zA-Z]+ [a-zA-Z]+/);
    assert.doesNotMatch(instruction,/\p{Script=Han}/u);
  }
  for(const edit of [{drink21:defaults.drink1},{drink1:defaults.drink0},{drink1:{...defaults.drink1,power:11}},
    {drink1:{...defaults.drink1,name:'  '}},{bar:' '},{truth:'## 亲密\nA'},{flight2:'\n '},
    {dare:'X'.repeat(501)},{tone2:'X'.repeat(1201)},{intimate:'true'}]){
    assert.equal(configSchema.partial().safeParse(edit).success,false);
  }
});

test('only small inline raster artwork is allowed and it stays out of event and pending data',()=>{
  const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const drink0={...defaults.drink0,image},game=fresh();
  const cfg=configSchema.parse({...defaults,drink0});
  const event=play(game,cfg,{type:'serve',id:0},start);
  assert.equal(cfg.drink0.image,image);
  assert.equal(event.drink.name,drink0.name);
  assert.equal(event.drink.image,undefined);
  assert.ok(!JSON.stringify(game).includes('base64'));
  for(const src of ['data:image/svg+xml;base64,WA==','data:image/jpeg;base64,WA==',
    'https://example.invalid/photo.jpg',image+'X'.repeat(131072)]){
    assert.equal(configSchema.partial().safeParse({drink0:{...drink0,image:src}}).success,false);
  }
});

test('typed game input excludes client-supplied results and drink approval',()=>{
  for(const action of [{type:'drink'},{type:'serve',id:1,accepted:true},{type:'serve',id:21},
    {type:'rps',bet:'drink'},{type:'rps',move:'rock',bet:'custom',custom:' '},
    {type:'dice',bet:'custom'},{type:'dice',bet:'truth',role:1},{type:'wheel',segment:0},
    {type:'reveal',index:-1},{type:'reveal',index:6},{type:'task',kind:'unknown'}]){
    assert.equal(gameActionSchema.safeParse(action).success,false);
  }
  assert.equal(gameActionSchema.safeParse({type:'rps',bet:'custom',move:'rock',custom:'Sing'}).success,true);
});

test('ordering is distinct from drinking, decisions use the original bottle once and only once',()=>{
  const game=fresh(),cfg=structuredClone(defaults);
  const serve=play(game,cfg,{type:'serve',id:9},start);
  assert.equal(serve.type,'serve');
  assert.equal(game.level,0);
  cfg.drink9.power=1;
  cfg.drink9.name='new';
  assert.equal(publicGame(game,start).pending.power,2.5);
  assert.throws(()=>play(game,cfg,{type:'serve',id:1},start));
  const receipt=resolveDrink(game,true,start);
  assert.equal(receipt.type,'drink');
  assert.equal(receipt.drink.name,defaults.drink9.name);
  assert.equal(game.level,2.5);
  assert.equal(game.pending,undefined);
  assert.throws(()=>resolveDrink(game,true,start));
  play(game,cfg,{type:'serve',id:9},start);
  assert.equal(resolveDrink(game,false,start).type,'refuse');
  assert.equal(game.level,2.5);
});

test('natural decay, time boundaries, and zero or negative drink power',()=>{
  const game={level:5,at:start};
  assert.equal(sober(game.level,game.at,start+120*minute),3);
  assert.equal(sober(5,start,start-1),5);
  assert.equal(sober(5,start,start+24*60*minute),0);
  assert.deepEqual([0,.99,1,3,5,7,9,10].map(stage),[0,0,1,2,3,4,5,5]);
  assert.equal(publicGame(game,start+150*minute).stage,1);
  assert.deepEqual(game,{level:5,at:start});
  for(const [power,expected] of [[0,4],[-1.5,2.5],[-10,0],[10,10],[1,10]]){
    const cfg={...defaults,drink2:{...defaults.drink2,power}};
    play(game,cfg,{type:'serve',id:2},start+60*minute);
    resolveDrink(game,true,start+60*minute);
    assert.equal(game.level,expected);
  }
});

test('all nine hand combinations settle correctly, drink wagers only affect a losing character',()=>{
  const moves=['rock','paper','scissors'];
  const winners=[['tie','role','player'],['player','tie','role'],['role','player','tie']];
  for(const [i,move] of moves.entries())for(const [j,role] of moves.entries()){
    const game=fresh();
    const e=play(game,defaults,{type:'rps',move,bet:'drink'},start,sequence(j));
    assert.deepEqual([e.player,e.role,e.winner],[move,role,winners[i][j]]);
    assert.equal(game.level,e.winner==='player'?1:0);
  }
});

test('dice and tasks honour the selected wager and the optional private question bank',()=>{
  const cfg={...defaults,truth:'普通题\n## 亲密\n加选题',dare:'大冒险'};
  for(const [bet,task] of [['truth','普通题'],['dare','大冒险'],['custom','只此一句']]){
    const result=play(fresh(),cfg,{type:'dice',bet,...(bet==='custom'?{custom:task}:{})},start,sequence(5,2));
    assert.deepEqual([result.player,result.role,result.winner,result.task],['6','3','player',task]);
  }
  const tie=play(fresh(),cfg,{type:'dice',bet:'truth'},start,first);
  assert.equal(tie.winner,'tie');
  assert.equal(tie.task,undefined);
  for(const [intimate,question] of [[false,'普通题'],[true,'加选题']]){
    assert.equal(play(fresh(),{...cfg,intimate},{type:'task',kind:'truth'},start,last).task,question);
  }
  for(let i=0;i<8;i++){
    const event=play(fresh(),cfg,{type:'wheel'},start,sequence(i));
    assert.equal(event.segment,i);
    assert.ok(event.task);
    if(i===0)assert.equal(event.task,'普通题');
    if(i===4)assert.equal(event.task,'大冒险');
  }
});

test('flight picks alternate, preserve revealed history and never disclose a hidden cup',()=>{
  const game=fresh();
  const opened=play(game,defaults,{type:'flight'},start,first);
  assert.equal(opened.type,'flight');
  const state=publicGame(game,start).flight;
  assert.deepEqual(state.picks,[]);
  assert.equal(state.left,6);
  const history=[];
  for(let round=0;round<3;round++){
    const index=[0,1,2,3,4,5].find(i=>!history.some(p=>p.index===i));
    const event=play(game,defaults,{type:'reveal',index},start,first);
    assert.deepEqual(event.picks.map(p=>p.by),['player','role']);
    history.push(...event.picks);
    assert.equal(event.picks[0].index,index);
    assert.equal(publicGame(game,start).flight.left,6-history.length);
    assert.throws(()=>play(game,defaults,{type:'reveal',index},start));
    assert.deepEqual(publicGame(game,start).flight.picks,history);
  }
  assert.equal(new Set(history.map(p=>p.index)).size,6);
  assert.equal(history.filter(p=>p.power===0).length,3);
  assert.equal(history.filter(p=>p.power===2.5).length,1);
  assert.equal(publicGame(game,start).flight.done,true);
  assert.equal(publicGame(game,start).flight.left,0);
  for(const p of history)assert.equal(Boolean(p.task),p.by==='player'&&p.power>0);
  const drinks=history.filter(p=>p.by==='role').reduce((total,p)=>total+p.power,0);
  assert.ok(Math.abs(game.level-drinks)<1e-8);
  assert.deepEqual(state.picks,[]);
  assert.equal(play(game,defaults,{type:'flight'},start+1).type,'flight');
  assert.equal(publicGame(game,start+1).flight.left,6);
});

test('flight deadline is measured from start, surviving a round trip without exposing answers',()=>{
  const cfg=structuredClone(defaults);
  for(let i=0;i<21;i++)cfg['drink'+i].name='hidden-'+i;
  const old=fresh(),expires=start+70*minute;
  const event=play(old,cfg,{type:'flight'},start);
  const game=JSON.parse(JSON.stringify(old));
  play(game,cfg,{type:'flight'},expires-1);
  const output=publicGame(game,expires-1);
  assert.equal(output.flight.started,start);
  assert.equal(output.flight.expires,expires);
  assert.equal(output.flight.expired,false);
  assert.ok(!JSON.stringify([output,event]).includes('hidden-'));
  assert.throws(()=>play(game,cfg,{type:'reveal',index:0},expires));
  assert.equal(publicGame(game,expires).flight.expired,true);
  assert.equal(publicGame(game,expires).flight.done,true);
  assert.equal(publicGame(game,expires).flight.left,0);
  assert.ok(!JSON.stringify(publicGame(game,expires)).includes('hidden-'));
  assert.equal(game.level,0);
  play(game,cfg,{type:'flight'},expires+1);
  assert.equal(publicGame(game,expires+1).flight.started,expires+1);
  play(game,cfg,{type:'abandon'},expires+1);
  assert.equal(publicGame(game,expires+1).flight.abandoned,true);
  assert.equal(publicGame(game,expires+1).flight.left,0);
  assert.throws(()=>play(game,cfg,{type:'reveal',index:1},expires+1));
  assert.ok(!JSON.stringify(publicGame(game,expires+1)).includes('hidden-'));
});

test('blind tasks use the strength of the revealed drink, current privacy setting and original menu snapshot',()=>{
  const cfg={...defaults,flight:'  light  \n## 亲密\nprivate',flight2:'medium',flight3:'heavy'};
  const game=fresh();
  // Keep the shuffle order, with tea alternatives selected from the regular and strongest groups.
  play(game,cfg,{type:'flight'},start,sequence(2,4,0,5,4,3,2,1));
  const changed={...cfg,drink2:{...cfg.drink2,name:'renamed',power:0}};
  const history=[];
  for(const [index,task] of [[3,'  light  '],[4,'medium'],[5,'heavy']]){
    const event=play(game,changed,{type:'reveal',index},start,first);
    assert.equal(event.task,task);
    history.push(event.picks[0].name);
  }
  assert.deepEqual(history,[cfg.drink2.name,cfg.drink4.name,cfg.drink9.name]);
  assert.equal(game.level,0);
  play(game,cfg,{type:'flight'},start,sequence(2,4,0,5,4,3,2,1));
  const event=play(game,{...cfg,intimate:true},{type:'reveal',index:3},start,last);
  assert.equal(event.task,'private');
  assert.equal(game.level,cfg.drink9.power);
});

test('a fully alcohol-free menu cannot silently restore alcoholic drinks for a blind flight',()=>{
  const game=fresh(),cfg=structuredClone(defaults);
  for(let i=0;i<21;i++)cfg['drink'+i].power=0;
  assert.throws(()=>play(game,cfg,{type:'flight'},start),/amber_not_enough_drinks/);
  assert.deepEqual(game,fresh());
  assert.throws(()=>play(game,cfg,{type:'abandon'},start),/amber_no_active_flight/);
  assert.deepEqual(game,fresh());
});
