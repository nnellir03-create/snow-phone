const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {runInNewContext}=require('node:vm');
const plants=runInNewContext(readFileSync(join(__dirname,'../frontend/dream-plants.js'),'utf8')+'\ncreateDreamPlants()');
const base=Date.parse('2026-12-27T04:00:00Z');
const day=n=>new Date(base+n*86400000).toISOString().slice(0,10);
const act=(g,kind,value,n=0)=>plants.act(g,kind,value,day(n),base+n*86400000);
const visit=(g,n,values={})=>plants.visit(g,{id:'visit-'+n,at:base+n*86400000,
  started:g.dream.active?.started??null,tool:'visit_dream_garden',day:day(n),actions:['care'],
  task:'sun',note:'I saved a spot for you.',...values},day(n));
const grow=(garden,species,first)=>{
  assert.ok(act(garden,'plant',species,first));
  for(let n=first;n<first+7;n++)assert.ok(act(garden,'care','water',n));
  assert.ok(act(garden,'archive','',first+6));
};

test('Private chat cannot change old pots or plant or move Dream flowers',()=>{
  const createTools=runInNewContext(readFileSync(join(__dirname,'../frontend/turn-actions.js'),'utf8')+'\ncreateTurnActions');
  const g={active:{species:'lemon',slot:1,care:2,health:100}};
  const tools=createTools({state:{couples:{a:{acceptedAt:base,garden:g}}},declinesGarden:()=>false,canAskTogether:()=>false});
  const check=()=>{
    const before=structuredClone(g);
    const choices=tools.privateTurnChoices({id:'a'},{turnId:'turn',text:'Garden'},new Set(['manage_shared_garden','tend_shared_plant']));
    assert.deepEqual(Object.keys(choices),[]);
    assert.deepEqual(structuredClone(g),before);
  };
  check();
  assert.ok(act(g,'plant','pinkrose'));
  check();
  for(let n=0;n<7;n++)assert.ok(act(g,'care','water',n));
  check();
  assert.ok(act(g,'archive','',6));
  check();
  assert.deepEqual(g.active,{species:'lemon',slot:1,care:2,health:100});
  Object.assign(g.active,{slot:7,care:8});
  check();
});

test('Either gardener can go first, seven actual care days bloom, and skipping days has no cost',()=>{
  const g={dream:{enabled:true}};
  assert.equal(act(g,'plant','camellia'),false);
  assert.ok(act(g,'plant','pinkrose'));
  assert.equal(act(g,'plant','lilybell'),false);
  const p=g.dream.active;
  assert.ok(visit(g,0));
  assert.equal(visit(g,0),false);
  assert.equal(visit(g,0,{id:'a later page'}),false);
  assert.ok(act(g,'care','water'));
  assert.equal(act(g,'care','dust'),false);
  assert.equal(p.days.length,1);
  assert.equal(plants.paired(p),1);
  assert.ok(act(g,'care','dust',20));
  assert.ok(visit(g,20));
  assert.equal(p.days.length,2);
  assert.equal(plants.paired(p),2);
  assert.equal(act(g,'archive','',20),false);
  for(let n=21;n<=25;n++)assert.ok(act(g,'care','water',n));
  assert.ok(visit(g,25));
  assert.equal(act(g,'care','sun',26),false);
  assert.equal(visit(g,26),false);
  assert.ok(act(g,'archive','',30));
  assert.equal(p.days.length,7);
  assert.equal(plants.paired(g.dream.beds[0]),3);
  assert.equal(g.dream.beds[0].notes.length,3);
  assert.equal(g.dream.active,undefined);
  assert.equal(act(g,'archive','',30),false);
});

test('The seed collection, repeated plantings and independent legacy journal survive a long garden',()=>{
  const old={count:2,user:'Unchanged 🌿',charNote:'Saved'};
  const g={journal:{rose:old},dream:{}};
  assert.equal(plants.seeds(g.dream).join(','),'pinkrose,lilybell,sweetpea');
  for(let i=0;i<30;i++){
    grow(g,plants.ids[i%18],i*8);
    assert.equal(plants.seeds(g.dream).length,Math.min(18,4+i));
    if(i===0){
      g.journal.pinkrose.charNote='First rose';
      g.dream.beds[0].user='First note';
    }
  }
  assert.equal(g.dream.beds.length,30);
  assert.equal(g.dream.beds[0].user,'First note');
  assert.equal(g.dream.beds[0].charNote,'First rose');
  assert.equal(g.journal.pinkrose.count,2);
  assert.equal(g.journal.pinkrose.charNote,undefined);
  assert.equal(g.journal.rose,old);
  const legacy={active:{species:'lemon',health:81,care:1}};
  const before=structuredClone(legacy);
  assert.equal(act(legacy,'plant','pinkrose'),true);
  assert.equal(act(legacy,'care','water'),true);
  assert.deepEqual(legacy.active,before.active);
  assert.equal(legacy.dream.active.days[0].user.task,'water');
});

test('Char can bring one early seed, leave an open invitation and touch a jellyfish in one visit',()=>{
  const g={dream:{enabled:true}};
  assert.ok(visit(g,0,{actions:['invite','touch','seed'],seed:'poppy'}));
  const d=g.dream;
  assert.equal(d.gift,'poppy');
  assert.equal(d.touchedAt,base);
  assert.equal(visit(g,1,{actions:['invite']}),false);
  assert.equal(visit(g,1,{actions:['seed'],seed:'camellia'}),false);
  assert.equal(act(g,'accept','camellia'),false);
  assert.ok(act(g,'accept','poppy'));
  assert.equal(visit(g,0,{id:'new page',actions:['seed'],seed:'camellia'}),false);
  assert.equal(plants.seeds(d).length,4);
  assert.ok(act(g,'plant','poppy',1));
  assert.ok(act(g,'watch','',500));
  assert.equal(d.invite,undefined);
  assert.equal(d.watched[0].note,'I saved a spot for you.');
  assert.equal(act(g,'watch','',500),false);
  for(const values of [{actions:['archive']},{actions:['touch','touch']},{actions:[]},
    {actions:['note'],started:0},{day:day(3)},{tool:'other'},{note:''}]){
    assert.equal(visit(g,2,values),false);
  }
  assert.ok(act(g,'visits',''));
  assert.equal(visit(g,2),false);
});

test('An early seed, accepted or waiting, never consumes the next earned unlock',()=>{
  for(const accepted of [true,false]){
    const g={dream:{enabled:true}};
    assert.ok(visit(g,0,{actions:['seed'],seed:'cosmos'}));
    if(accepted)assert.ok(act(g,'accept','cosmos'));
    grow(g,'pinkrose',1);
    assert.ok(plants.seeds(g.dream).includes('ranunculus'));
    if(!accepted){
      assert.equal(g.dream.gift,'cosmos');
      assert.ok(act(g,'accept','cosmos',9));
    }
    assert.equal(plants.seeds(g.dream).length,5);
  }
});

test('Shards reflect distinct paired days across pots and completed invitations without editing old saves',()=>{
  const g={dream:{enabled:true}};
  assert.ok(act(g,'plant','pinkrose'));
  for(let n=0;n<7;n++)assert.ok(act(g,'care','water',n));
  assert.ok(visit(g,6,{actions:['care','invite']}));
  assert.equal(plants.shards(g.dream).earned,1);
  assert.ok(act(g,'archive','',6));
  assert.ok(act(g,'plant','lilybell',6));
  assert.ok(visit(g,6,{id:'second pot'}));
  assert.ok(act(g,'care','dust',6));
  assert.equal(plants.shards(g.dream).earned,1);
  assert.ok(act(g,'watch','',7));
  assert.ok(visit(g,7,{actions:['invite','care']}));
  assert.ok(act(g,'watch','',7));
  assert.equal(act(g,'watch','',7),false);
  assert.ok(act(g,'care','sun',7));
  const before=JSON.stringify(g);
  const {earned,balance,cost}=plants.shards(g.dream);
  assert.deepEqual({earned,balance,cost},{earned:4,balance:4,cost:3});
  assert.equal(JSON.stringify(g),before);
});

test('Exchange spends once, skips reserved or unlocked seeds and keeps both other unlock paths',()=>{
  const empty={};
  assert.equal(act(empty,'exchange','cosmos'),false);
  assert.deepEqual(empty,{});
  const g={dream:{enabled:true}};
  assert.ok(visit(g,0,{actions:['seed'],seed:'cosmos'}));
  assert.ok(act(g,'plant','pinkrose'));
  for(let n=1;n<=7;n++){
    assert.ok(act(g,'care','water',n));
    assert.ok(visit(g,n));
    if(n===2)assert.equal(act(g,'exchange','ranunculus',n),false);
  }
  assert.deepEqual([...plants.shards(g.dream).choices],Array.from(plants.ids.slice(4)));
  for(const id of ['pinkrose','cosmos','unknown'])assert.equal(act(g,'exchange',id,7),false);
  assert.ok(act(g,'exchange','ranunculus',7));
  const saved=JSON.parse(JSON.stringify(g));
  assert.equal(act(saved,'exchange','ranunculus',7),false);
  assert.equal(plants.shards(saved.dream).balance,4);
  assert.equal(saved.dream.gift,'cosmos');
  assert.ok(act(saved,'archive','',7));
  assert.ok(plants.seeds(saved.dream).includes('forgetmenot'));
  assert.ok(act(saved,'accept','cosmos',7));
  assert.ok(act(saved,'exchange','poppy',7));
  assert.equal(plants.shards(saved.dream).balance,1);
  assert.equal(plants.seeds(saved.dream).length,7);
  assert.ok(act(saved,'plant','ranunculus',8));
});

test('A complete album still accepts jellyfish invitations and retains its shard balance',()=>{
  const g={dream:{enabled:true,found:Array.from(plants.ids.slice(3))}};
  for(let n=0;n<3;n++){
    assert.ok(visit(g,n,{actions:['invite']}));
    assert.ok(act(g,'watch','',n));
  }
  assert.equal(plants.shards(g.dream).choices.length,0);
  assert.equal(act(g,'exchange','poppy',3),false);
  assert.equal(plants.shards(g.dream).balance,3);
});
