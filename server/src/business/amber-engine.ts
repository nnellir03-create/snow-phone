import {randomInt} from 'node:crypto';
import {z} from 'zod';

const hour=60*60*1000;
const flightTime=70*60*1000;
const clamp=(value:number)=>Math.max(0,Math.min(10,value));
type Draw=(upperExclusive:number)=>number;

export function sober(level:number,at:number,now:number){
  return clamp(level-Math.max(0,now-at)/hour);
}

export function stage(level:number){
  return level<1?0:level<3?1:level<5?2:level<7?3:level<9?4:5;
}

// These English defaults are for the model. The editable strings below are display content.
export const defaultRules='Either of you can decline a drink. Agree on the stakes before a game. Keep all drinking and game outcomes fictional.';
export const defaultTones=[
  'Speak in your usual voice.',
  'Relax a little and allow yourself an occasional light joke.',
  'Sound a little warmer and more willing to share a personal thought.',
  'Slow down and pause from time to time.',
  'Use shorter phrases and let a thought trail off occasionally.',
  'Sound sleepy and distracted. You may want to rest at the bar.',
] as const;

function isArtwork(value:string){
  if(!value)return true;
  const match=/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/u.exec(value);
  if(!match)return false;
  const bytes=Buffer.from(match[2],'base64');
  if(bytes.toString('base64')!==match[2])return false;
  if(match[1]==='png')return bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'&&bytes.toString('latin1',12,16)==='IHDR';
  if(match[1]==='jpeg')return bytes.subarray(0,3).toString('hex')==='ffd8ff';
  return bytes.toString('latin1',0,4)==='RIFF'&&bytes.toString('latin1',8,12)==='WEBP';
}

const required=(max:number)=>z.string().max(max).refine(value=>value.trim().length>0);
const drinkSchema=z.strictObject({
  id:z.int().min(0).max(20),name:required(64),en:z.string().max(96),cat:required(36),desc:z.string().max(600),
  power:z.number().min(-10).max(10),art:z.int().min(0).max(13),image:z.string().max(131072).refine(isArtwork).optional(),
});
type Drink=z.infer<typeof drinkSchema>;
type DrinkKey=`drink${Exclude<keyof typeof menu,keyof readonly unknown[]> & string}`;
type ToneKey=`tone${Exclude<keyof typeof defaultTones,keyof readonly unknown[]> & string}`;
const drinkKey=(id:number)=>`drink${id}` as DrinkKey;

function questions(raw:string,intimate:boolean){
  const lines=raw.split(/\r\n?|\n/u);
  const marker=lines.findIndex(line=>line.trim()==='## 亲密');
  const active=marker<0||intimate?lines:lines.slice(0,marker);
  return active.filter(line=>line.trim()&&line.trim()!=='## 亲密');
}
const bank=z.string().max(8192).refine(raw=>
  questions(raw,false).length>0&&questions(raw,true).every(line=>line.length<=500));

const menu=[
  ['威士忌','Whisky','橡木、焦糖和一小块慢慢融化的冰。',1,0],
  ['清酒','Sake','细小的瓷杯里，留一点米香。',.7,1],
  ['梅子酒','Umeshu','青梅的酸甜压在冰块下面。',.6,2],
  ['啤酒','Beer','绵密的泡沫里有麦芽香。',.5,3],
  ['金汤力','Gin & Tonic','青柠与杜松子的清爽尾调。',.8,4],
  ['白兰地','Brandy','暖金色的果香，留着一点橡木味。',1.2,5],
  ['黑朗姆','Dark Rum','焦糖与香草的深色甜味。',1,6],
  ['龙舌兰','Tequila','清脆的青柠和一小撮盐。',1,7],
  ['伏特加','Vodka','杯壁结了一层薄薄的霜。',1,8],
  ['长岛冰茶','Long Island Iced Tea','柠檬、薄荷与可乐，茶色里藏着几种基酒。',2.5,9],
  ['葡萄架','Grape Arbor','葡萄和冰块的碰撞像一阵夏雨。',.6,10],
  ['3:47 AM','3:47 AM','浮在深色酒液上的一层咖啡香。',1,11],
  ['墨绿','Ink Green','绿意里藏着薄荷和柑橘的气息。',.9,12],
  ['莫斯科骡子','Moscow Mule','铜杯里升起姜汁的辛香。',1,13],
  ['琥珀灯','Amber Lamp','蜂蜜、橙皮和一丝烟熏香。',1.3,0],
  ['雨巷','Drizzle','紫苏揉进了梅子汽水里。',.4,2],
  ['海边来信','Letters from the Sea','盐渍柠檬边，藏了一颗青橄榄。',1.1,4],
  ['夜航','Night Ferry','可可、香草与浓得化不开的咖啡。',1.8,11],
  ['青柠苏打','Lime Soda','不含酒精。气泡带着一缕凉意。',0,12],
  ['葡萄月光','Grape Moon','无酒精果饮，杯底是对半切开的葡萄。',0,10],
  ['薄荷冰茶','Mint Iced Tea','无酒精茶饮，游戏中稍微降低角色的醉意。',-.5,9],
] as const;
const drinkFields=Object.fromEntries(
  menu.map((_,i)=>[drinkKey(i),drinkSchema.refine(d=>d.id===i)]),
) as Record<DrinkKey,typeof drinkSchema>;
const tone=z.string().max(1200);
const toneFields=Object.fromEntries(defaultTones.map((_,i)=>['tone'+i,tone])) as Record<ToneKey,typeof tone>;
export const configSchema=z.strictObject({
  bar:required(64),subtitle:z.string().max(64),rules:z.string().max(1200),intimate:z.boolean(),
  truth:bank,dare:bank,flight:bank,flight2:bank,flight3:bank,...drinkFields,...toneFields,
});
export type AmberConfig=z.infer<typeof configSchema>;
export const defaultConfig=configSchema.parse({
  bar:'AMBER',subtitle:'AFTERHOURS',rules:'各自决定喝不喝。游戏开始前，先约好输家要做什么。',intimate:false,
  truth:'最近一次想起我，是在做什么？\n你第一次见我时，在想什么？\n如果明天放假，我们去哪儿？\n今晚最想听哪首歌？\n## 亲密\n你有没有想过和我一起醒来的早晨？',
  dare:'用三个词描述我们第一次见面的情景。\n给今天的相遇取一个电影名。\n写一句七个字的晚安。\n用一句话模仿对方的口头禅。\n## 亲密\n写一句只有我们能看懂的情话。',
  flight:'分享一件今天让你开心的小事。\n用三个词形容今晚。\n为这家酒吧挑一首歌。\n## 亲密\n给对方取一个专属昵称。',
  flight2:'给今晚的酒局起个名字。\n讲一件我们一起做过的傻事。\n说一件想一起完成的小事。\n## 亲密\n说说你会怎样布置我们的家。',
  flight3:'把藏了很久的一句真心话写出来。\n说说你最想重温的那个瞬间。\n写一句想在一年后读到的话。\n## 亲密\n说说你最心动的那一刻。',
  tone0:'照平时的方式聊天。',tone1:'稍微放松一些。',tone2:'话里带一点笑意，更愿意分享心事。',
  tone3:'语速慢下来，偶尔停顿。',tone4:'想到什么就说什么，语句变短。',tone5:'说话断断续续，不太跟得上话题。',
  ...Object.fromEntries(menu.map(([name,en,desc,power,art],id)=>[drinkKey(id),{id,name,en,desc,power,art,cat:id<10?'常备酒单':'特调'}])),
});

const bet=z.enum(['truth','dare','drink','custom']);
const stake={bet,custom:z.string().max(240).optional()};
const moves=['rock','paper','scissors'] as const;
export const gameActionSchema=z.discriminatedUnion('type',[
  z.strictObject({type:z.literal('serve'),id:drinkSchema.shape.id}),
  z.strictObject({type:z.literal('dice'),...stake}),
  z.strictObject({type:z.literal('rps'),...stake,move:z.enum(moves)}),
  z.strictObject({type:z.literal('task'),kind:z.enum(['truth','dare'])}),
  z.strictObject({type:z.literal('wheel')}),
  z.strictObject({type:z.literal('flight')}),
  z.strictObject({type:z.literal('reveal'),index:z.int().min(0).max(5)}),
  z.strictObject({type:z.literal('abandon')}),
]).refine(action=>!('bet' in action)||action.bet!=='custom'||Boolean(action.custom?.trim()));
export type AmberAction=z.infer<typeof gameActionSchema>;
type Bottle=Omit<Drink,'image'>;
type Cup=Pick<Bottle,'name'|'power'>;
type Picked=Cup&{index:number;by:'player'|'role';task?:string};
type Flight={started:number;cups:Cup[];picks:Picked[];abandoned?:boolean};
export type AmberGame={level:number;at:number;flight?:Flight;pending?:Bottle};
export type AmberEvent={
  type:AmberAction['type']|'drink'|'refuse';title:string;text:string;drink?:Bottle;
  player?:string;role?:string;winner?:'player'|'role'|'tie';bet?:z.infer<typeof bet>;
  task?:string;segment?:number;picks?:Picked[];
};

function publicFlight(flight:Flight,now:number){
  const {started,picks}=flight,expires=started+flightTime;
  const abandoned=flight.abandoned===true;
  const expired=!abandoned&&picks.length<6&&now>=expires;
  const done=abandoned||expired||picks.length===6;
  return {started,expires,abandoned,expired,done,left:done?0:6-picks.length,picks:picks.map(p=>({...p}))};
}

export function publicGame(game:AmberGame,now:number){
  const level=sober(game.level,game.at,now);
  const pending=game.pending;
  return {level,at:now,stage:stage(level),
    flight:game.flight&&publicFlight(game.flight,now),
    pending:pending&&{id:pending.id,name:pending.name,power:pending.power,art:pending.art}};
}

function consume(game:AmberGame,power:number,now:number){
  game.level=clamp(sober(game.level,game.at,now)+power);
  game.at=Math.max(now,game.at);
}

export function resolveDrink(game:AmberGame,accepted:boolean,now:number):AmberEvent{
  const drink=game.pending;
  if(!drink)throw Error('amber_no_pending_drink');
  delete game.pending;
  if(accepted!==true)return {type:'refuse',title:drink.name,text:'角色婉拒了这杯饮品。',drink};
  consume(game,drink.power,now);
  return {type:'drink',title:drink.name,text:'角色喝下了这杯饮品。',drink};
}

function drawQuestion(config:AmberConfig,key:'truth'|'dare'|'flight'|'flight2'|'flight3',draw:Draw){
  const pool=questions(config[key],config.intimate);
  return pool[draw(pool.length)];
}

const stakeNames={truth:'真心话',dare:'大冒险',drink:'喝一杯',custom:'自定义约定'};
function duel(game:AmberGame,config:AmberConfig,action:Extract<AmberAction,{type:'dice'|'rps'}>,now:number,draw:Draw):AmberEvent{
  const {type,bet}=action;
  const dice=type==='dice';
  const mine=dice?draw(6):moves.indexOf(action.move);
  const other=draw(dice?6:3);
  const won=dice?mine>other:(mine-other+3)%3===1;
  const winner=mine===other?'tie':won?'player':'role';
  const choice=(i:number)=>dice?String(i+1):moves[i];
  const label=(i:number)=>dice?String(i+1)+' 点':['石头','布','剪刀'][i];
  const result=winner==='tie'?'平局':won?'你赢了':'角色赢了';
  const event:AmberEvent={type,player:choice(mine),role:choice(other),winner,bet,
    title:(dice?'骰子':'猜拳')+' · '+result,text:'你 '+label(mine)+'，角色 '+label(other)+'。'};
  if(winner==='tie')return event;
  const loser=won?'角色':'你';
  if(bet==='drink'){
    if(won)consume(game,1,now);
    event.text+=won?'角色按约定喝了一杯。':'本轮约定为喝一杯，仅作游戏记录。';
  }else{
    event.task=bet==='custom'?action.custom:drawQuestion(config,bet,draw);
    event.text+=loser+'的'+stakeNames[bet]+' · '+event.task;
  }
  return event;
}

const wheel=['真心话','再转一次','唱一句','点首歌','大冒险','讲笑话','换你问','说晚安'];
function spin(config:AmberConfig,draw:Draw):AmberEvent{
  const segment=draw(wheel.length);
  const task=segment===0?drawQuestion(config,'truth',draw):segment===4?drawQuestion(config,'dare',draw):wheel[segment];
  return {type:'wheel',segment,task,title:'幸运轮盘 · '+wheel[segment],text:task};
}

function deal(config:AmberConfig,now:number,draw:Draw):Flight{
  const drinks=menu.map((_,i)=>config[drinkKey(i)]).filter(drink=>drink.power>0);
  const strongest=Math.max(...drinks.map(d=>d.power));
  const regular=drinks.filter(d=>d.power<strongest);
  const strong=drinks.filter(d=>d.power===strongest);
  if(!regular.length)throw Error('amber_not_enough_drinks');
  function pour(pool:Drink[]){
    const {name,power}=pool[draw(pool.length)];
    return {name,power};
  }
  const water=()=>({name:'白水',power:0});
  const cups=[water(),water(),water(),pour(regular),pour(regular),pour(strong)];
  for(let i=cups.length-1;i>0;i--){
    const j=draw(i+1);
    [cups[i],cups[j]]=[cups[j],cups[i]];
  }
  return {started:now,cups,picks:[]};
}

function reveal(game:AmberGame,flight:Flight,config:AmberConfig,index:number,now:number,draw:Draw):AmberEvent{
  const remaining=flight.cups.map((_,i)=>i).filter(i=>!flight.picks.some(p=>p.index===i));
  if(!remaining.includes(index))throw Error('amber_cup_revealed');
  const others=remaining.filter(i=>i!==index),other=others[draw(others.length)];
  const player:Picked={index,by:'player',...flight.cups[index]};
  const role:Picked={index:other,by:'role',...flight.cups[other]};
  if(player.power>0){
    const key=player.power<.8?'flight':player.power<1.5?'flight2':'flight3';
    player.task=drawQuestion(config,key,draw);
  }
  if(role.power>0)consume(game,role.power,now);
  flight.picks.push(player,role);
  const text='你揭开 '+(index+1)+' 号杯，'+player.name+'。角色揭开 '+(other+1)+' 号杯，'+role.name+'。';
  return {type:'reveal',title:'六杯盲品',text:text+(player.task?'你的任务 · '+player.task:''),
    task:player.task,picks:[{...player},{...role}]};
}

/** Mutate one character's server-only game. Never put the private cup list in a response. */
export function play(game:AmberGame,config:AmberConfig,action:AmberAction,now:number,draw:Draw=randomInt):AmberEvent{
  if(game.pending)throw Error('amber_drink_pending');
  const {type}=action;
  switch(type){
    case 'serve':{
      const {image:_,...drink}=config[drinkKey(action.id)];
      game.pending=drink;
      return {type,title:drink.name,text:'你为角色点了一杯'+drink.name+'。',drink:{...drink}};
    }
    case 'rps':case 'dice':return duel(game,config,action,now,draw);
    case 'task':{
      const task=drawQuestion(config,action.kind,draw);
      return {type,title:stakeNames[action.kind],text:task,task};
    }
    case 'wheel':return spin(config,draw);
    case 'flight':{
      const resume=game.flight&&!publicFlight(game.flight,now).done;
      if(!resume)game.flight=deal(config,now,draw);
      return {type,title:'六杯盲品',text:resume?'继续上一轮盲品。':'六只暗杯，双方轮流揭杯，由你先选。'};
    }
    case 'reveal':case 'abandon':{
      const flight=game.flight;
      if(!flight||publicFlight(flight,now).done)throw Error('amber_no_active_flight');
      if(type==='reveal')return reveal(game,flight,config,action.index,now,draw);
      flight.abandoned=true;
      return {type,title:'结束盲品',text:'未揭开的杯子已收走。'};
    }
  }
}
