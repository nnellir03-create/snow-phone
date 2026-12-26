import type {DatabaseSync} from 'node:sqlite';
import {decodeRecord} from './library-import.ts';

type Fields=Record<string,unknown>;
type Selection={name:string;row:Fields};
const excerpt=(text:unknown,max:number)=>String(text??'').trim().slice(0,max).replace(/[\uD800-\uDBFF]$/u,'');
type Garden={
  active?:{species:string;slot:number;health:number;care:number;done:string;careSlots?:Record<string,number>;note?:{text?:string}};
  journal?:Record<string,{count:number;harvest?:unknown;charNote?:string}>;lastAgentTurn?:string;agentTurns?:string[];
};

function record(db:DatabaseSync,domain:string,id:string,role:string){
  const row=db.prepare('SELECT revision,payload FROM app_records WHERE domain=? AND id=? AND role_id=? AND deleted=0').get(domain,id,role);
  if(row)return {revision:Number(row.revision),data:JSON.parse(String(row.payload))};
}

function keepsakeReceipt(db:DatabaseSync,role:string,turn:string,args:Fields){
  const source=()=>db.prepare(`SELECT id,json_extract(payload,'$.text') AS text FROM messages
    WHERE role_id=? AND turn_id=? AND author='user' AND deleted=0 AND replaced_by_attempt IS NULL
    AND NOT coalesce(json_extract(payload,'$.revoked'),0)`).get(role,turn);
  const original=source();
  const saved=()=>record(db,'keepsake',JSON.stringify([role,original?.id]),role);
  const before=saved();
  return ()=>{
    const current=source(),after=saved();
    return !!original&&typeof original.text==='string'&&current?.id===original.id&&current.text===original.text&&
      (!before||before.data.by==='user')&&!!after&&after.revision>(before?.revision??0)&&
      after.data.by===(before?'both':'char')&&after.data.text===original.text&&
      (!args.comment||after.data.charNote===args.comment);
  };
}

function readingReceipt(db:DatabaseSync,role:string,turn:string,args:Fields){
  const books=db.prepare(`SELECT b.id,b.payload,s.version_id,s.payload AS position FROM reading_states s
    JOIN books b ON b.id=s.book_id WHERE s.char_id=? AND b.deleted=0`);
  const discussion=db.prepare('SELECT payload FROM reading_discussions WHERE book_id=? ORDER BY ordinal DESC');
  const operation='char-bubble:'+turn;
  const bubble=(id:string)=>{
    for(const row of discussion.iterate(id)){
      const item=decodeRecord(String(row.payload));
      if(item.operation===operation)return item;
    }
  };
  const before=new Map(books.all(role).map(row=>[String(row.id),{row,prior:bubble(String(row.id))}]));
  return (value:Fields)=>value.status==='unavailable'||books.all(role).some(row=>{
    const id=String(row.id),old=before.get(id);
    if(!old||old.row.version_id!==row.version_id||!!old.prior!==(value.status==='already_recorded'))return false;
    const title=excerpt(decodeRecord(String(row.payload)).title,60);
    if(value.title!==title)return false;
    const item=bubble(id),anchor=decodeRecord(String(old.row.position)).anchor;
    return item?.charId===role&&item.question===''&&item.answer===args.text&&
      (old.prior?old.prior.answer===item.answer&&old.prior.charId===role&&old.prior.anchor===item.anchor:
        item.anchor===anchor&&decodeRecord(String(row.position)).anchor===anchor);
  });
}

function linkedMessage(db:DatabaseSync,role:string,key:string,id:string,author='char'){
  const row=db.prepare(`SELECT payload FROM messages WHERE role_id=? AND author=? AND deleted=0
    AND replaced_by_attempt IS NULL AND json_extract(payload,?)=? AND NOT coalesce(json_extract(payload,'$.revoked'),0)`)
    .get(role,author,'$.'+key,id);
  if(row)return JSON.parse(String(row.payload)) as Fields;
}

function walletReceipt(db:DatabaseSync,role:string,turn:string,args:Fields){
  const id='char-gift:'+role+':'+turn;
  const entry=()=>db.prepare("SELECT cents,payload FROM wallet_ledger WHERE owner_id='user' AND id=?").get('transfer:'+id);
  const before=entry();
  return (value:Fields)=>{
    const row=entry();
    if(!row||row.cents!==args.cents||row.cents!==value.cents||!!before!==(value.status==='already_recorded'))return false;
    const {roleFunds,kind}=JSON.parse(String(row.payload)),message=linkedMessage(db,role,'transferId',id);
    return kind==='transfer'&&roleFunds?.role===role&&roleFunds.delta===-Number(row.cents)&&
      message?.kind==='transfer'&&message.transferCents===row.cents&&message.transferNote===(args.note as string|undefined)?.trim();
  };
}

// Fixed takeout items have names, but no persisted product IDs.
const dishes=new Map(Object.entries({'beef-noodles':'红烧牛肉面','scallion-noodles':'葱油拌面','pork-dumplings':'鲜肉小笼包',
  'vegetable-buns':'香菇青菜包','soy-milk':'无糖豆浆','chicken-rice':'照烧鸡腿饭','tomato-beef-rice':'番茄肥牛饭',
  'grape-tea':'满杯葡萄茉莉','bubble-milk':'黑糖珍珠鲜奶'}));

function giftReceipt(db:DatabaseSync,role:string,turn:string,name:string,args:Fields,selected?:Selection){
  const id='gift-'+turn,shop=name.includes('shopping'),domain=shop?'shopping':'takeout';
  const before=db.prepare('SELECT 1 FROM orders WHERE id=?').get(id);
  return (value:Fields)=>{
    if(value.status==='unavailable')return true;
    if(before||value.orderId!==id)return false;
    const row=db.prepare('SELECT payload FROM orders WHERE id=? AND role_id=? AND domain=? AND deleted=0').get(id,role,domain);
    if(!row)return false;
    const order=JSON.parse(String(row.payload)),item=(shop?order.lines:order.items)?.[0];
    if(order.payment!=='character'||order.recipientId!=='user'||order.roleFunds?.role!==role||
       order.roleFunds.delta!==-Number(value.cents)||!item||!linkedMessage(db,role,shop?'shopOrderId':'deliveryOrderId',id))return false;
    if(shop?item.title!==value.title||item.cents!==value.cents:item.name!==value.title||Math.round(order.total*100)!==value.cents)return false;
    if(args.ref)return selected?.name==='browse_'+domain&&selected.row.cents===value.cents&&
      selected.row.title===excerpt(value.title,shop?55:40)&&(shop||selected.row.shop===excerpt(order.shop,40));
    return shop?item.id===args.product:item.name===dishes.get(String(args.dish));
  };
}

function gardenEffect(before:Garden,after:Garden,turn:string,args:Fields,value:Fields){
  if(before.agentTurns?.includes(turn)||before.lastAgentTurn===turn||after.lastAgentTurn!==turn||
     !after.agentTurns?.includes(turn)||args.task!==value.task)return false;
  if(args.species){
    const key=String(args.species),prior=before.journal?.[key],current=after.journal?.[key];
    return !!prior?.harvest&&prior.count>0&&typeof prior.charNote!=='string'&&current?.count===prior.count&&current.charNote===args.comment;
  }
  const task=String(args.task),prior=before.active,plant=after.active;
  if(task.startsWith('plant_'))return !prior&&plant?.species===task.slice(6)&&plant.care===0;
  if(!prior)return false;
  if(task==='harvest')return !plant&&prior.care>=8&&
    after.journal?.[prior.species]?.count===(before.journal?.[prior.species]?.count??0)+1;
  if(!plant||plant.species!==prior.species||plant.slot!==prior.slot)return false;
  if(task==='leave_note')return !prior.note?.text&&plant.note?.text===args.message;
  if(prior.careSlots?.[task]===prior.slot||plant.careSlots?.[task]!==plant.slot)return false;
  if(task==='prune')return true;
  return !prior.done&&plant.done==='char'&&plant.care===prior.care+1&&plant.care===value.care&&
    plant.health===Math.min(100,prior.health+5)&&plant.health===value.health&&plant.note?.text===args.message;
}

// Pin before sending the operation. A pre-existing match cannot prove this turn committed.
export function roleToolReceipt(db:DatabaseSync,role:string,turn:string,name:string,args:Fields,selected?:Selection){
  if(name==='give_user_simulated_money')return walletReceipt(db,role,turn,args);
  if(['place_shopping_order','place_takeout_order','send_shopping_gift','send_takeout_gift'].includes(name))
    return giftReceipt(db,role,turn,name,args,selected);
  if(name==='create_calendar_event'){
    const latest=Number(db.prepare('SELECT coalesce(max(rowid),0) AS id FROM calendar_events').get()!.id);
    return (value:Fields)=>{
      const row=db.prepare('SELECT payload FROM calendar_events WHERE id=? AND role_id=? AND rowid>? AND deleted=0')
        .get(String(value.eventId),role,latest);
      if(!row)return false;
      const event=JSON.parse(String(row.payload));
      return event.title===args.title&&event.date===args.date&&event.time===args.time&&event.repeat==='never'&&!event.reminder;
    };
  }
  if(name==='leave_reading_bubble')return readingReceipt(db,role,turn,args);
  if(name==='keep_message')return keepsakeReceipt(db,role,turn,args);
  if(!['couple_question','comment_garden_harvest','tend_shared_plant','manage_shared_garden'].includes(name))return;
  const before=record(db,'couple',role,role);
  return (value:Fields)=>{
    const after=record(db,'couple',role,role);
    if(!before?.data.acceptedAt||!after?.data.acceptedAt||after.revision<=before.revision)return false;
    if(name==='couple_question'){
      const invitation=after.data.invitation;
      return before.data.invitation?.sourceTurn!==turn&&invitation?.sourceTurn===turn&&
        invitation.kind==='answer'&&invitation.question===args.question;
    }
    return gardenEffect(before.data.garden??{},after.data.garden??{},turn,args,value);
  };
}
