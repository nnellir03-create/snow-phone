import {createHash} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {fail} from '../contracts.ts';
import {record,validId} from './conversation-import.ts';
import {canonical,type ConversationRepository} from './conversation-repository.ts';
import {appFields,appSnapshot,ordered,roleValue,trackSnapshot,type AppPlan} from './apps-import.ts';
import type {Profile} from './profile-repository.ts';

const tables={note:'notes',worldbook:'worldbooks',playlist:'shared_playlists',order:'orders',wallet:'wallets',app:'app_records'} as const;
type Kind=keyof typeof tables;
type Row={id:string;role_id:string|null;ordinal:number;revision:number;deleted:number;payload:string;domain?:string};
type Edit={action:'edit';kind:'note'|'worldbook'|'playlist'|'app';id:string;revision:number;role?:string;value:unknown;remove?:boolean};
type Link={role:string;id:string;value:Profile};
type Checkout={action:'checkout';id:string;role?:string;domain:'shopping'|'takeout';value:Profile;walletRevision:number;cart?:{revision:number;ids:string[]};messages:Link[]};
type OrderChange={action:'order';id:string;revision:number;value:Profile;messages:Link[]};
type Entry={action:'ledger';revision:number;value:Profile;messages:Link[]};
export type AppCommand=Edit|Checkout|OrderChange|Entry|{action:'settle-salary';revision:number};

const opening=1100000;
const list=(value:unknown)=>Array.isArray(value)?value:[];
const safeMoney=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value);
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const scoped=(kind:Kind)=>kind==='app'?" AND domain='remaining-app'":"";
const decode=(row:Row)=>({...row,value:JSON.parse(row.payload) as Profile,payload:undefined});

export function validSalaryCursor(value:unknown):value is number{
  return safeMoney(value)&&value>=0;
}
export function hasSalaryConflict(db:DatabaseSync){
  return Boolean(db.prepare(`SELECT 1 FROM wallet_ledger WHERE owner_id='user' AND id GLOB 'salary:*'
    AND (cents<>600000 OR json_extract(payload,'$.kind') IS NOT 'salary'
      OR json_extract(payload,'$.id') IS NOT id OR json_extract(payload,'$.cents') IS NOT cents
      OR id NOT GLOB 'salary:[0-9][0-9][0-9][0-9]-[01][0-9]-05'
      OR substr(id,13,2) NOT BETWEEN '01' AND '12') LIMIT 1`).get());
}
export class AppsRepository {
  constructor(private readonly db:DatabaseSync,private readonly transaction:<T>(run:()=>T)=>T,
    private readonly conversations:ConversationRepository){}
  private ready(){
    if(!this.db.prepare('SELECT 1 FROM imports WHERE apps_summary IS NOT NULL').get())return fail(409,'business_apps_legacy');
  }
  private rows(kind:Kind){
    return this.db.prepare('SELECT * FROM '+tables[kind]+' WHERE deleted=0'+scoped(kind)+' ORDER BY ordinal,id').all() as Row[];
  }
  private get(kind:Kind,id:string){
    return this.db.prepare('SELECT * FROM '+tables[kind]+' WHERE id=?'+scoped(kind)).get(id) as Row|undefined;
  }
  private profile(role:string){
    if(!this.db.prepare("SELECT 1 FROM profiles WHERE kind='char' AND id=?").get(role))return fail(404,'business_role_not_found');
    return role;
  }
  private row(kind:Kind,id:string,revision:number){
    const old=this.get(kind,id);
    if((old?.revision??0)!==revision||old?.deleted)return fail(409,'business_revision_conflict');
    return old;
  }
  private put(kind:Kind,id:string,role:string|null,value:unknown,old?:Row,domain?:Checkout['domain'],ordinal?:number){
    const table=tables[kind];
    const position=old?.ordinal??ordinal??Number(this.db.prepare('SELECT COALESCE(MAX(ordinal),-1)+1 AS next FROM '+table).get()?.next);
    const payload=JSON.stringify(value);
    if(old){
      this.db.prepare('UPDATE '+table+' SET payload=?,revision=revision+1 WHERE id=?').run(payload,id);
    }else if(kind==='app'||kind==='order'){
      this.db.prepare('INSERT INTO '+table+'(id,role_id,ordinal,payload,domain,revision) VALUES(?,?,?,?,?,1)').run(id,role,position,payload,domain??'remaining-app');
    }else{
      this.db.prepare('INSERT INTO '+table+'(id,role_id,ordinal,payload) VALUES(?,?,?,?)').run(id,role,position,payload);
    }
    return this.get(kind,id)!;
  }
  private children(table:'worldbook_entries'|'playlist_entries'|'order_lines',id:string,values:unknown[]){
    this.db.prepare('DELETE FROM '+table+' WHERE owner_id=?').run(id);
    const insert=this.db.prepare('INSERT INTO '+table+'(owner_id,ordinal,payload) VALUES(?,?,?)');
    values.forEach((value,ordinal)=>insert.run(id,ordinal,JSON.stringify(value)));
  }
  private bookRoles(id:string,roles:unknown[],resolve:(value:unknown)=>string|null){
    this.db.prepare('DELETE FROM worldbook_roles WHERE owner_id=?').run(id);
    const insert=this.db.prepare('INSERT INTO worldbook_roles(owner_id,ordinal,role_id,payload) VALUES(?,?,?,?)');
    roles.forEach((value,ordinal)=>{
      const role=resolve(value);
      if(role!==null)insert.run(id,ordinal,role,JSON.stringify(value));
    });
  }
  private balance(wallet:Row|undefined){
    return wallet?Number(this.db.prepare('SELECT COALESCE(SUM(cents),0) AS total FROM wallet_ledger WHERE owner_id=?').get(wallet.id)?.total):opening;
  }
  private link(messages:Link[],role?:string,field?:string,id?:string,allowReply=false){
    for(const message of messages){
      if((role!==undefined&&message.role!==role)||(field&&message.value[field]!==id&&!(allowReply&&message.value[field]===undefined&&message.value.author==='char')))return fail(400,'business_app_message_mismatch');
      this.profile(message.role);
      this.conversations.appendLinkedMessage(message.role,message.id,message.value);
    }
  }
  private orderAmount(domain:Checkout['domain'],value:Profile){
    if(domain==='takeout'){
      if(typeof value.total!=='number'||!Number.isFinite(value.total))return -1;
      return Math.round(value.total*100);
    }
    const rows=list(value.lines);
    if(!rows.length)return -1;
    let total=0;
    for(const row of rows){
      if(!record(row)||!safeMoney(row.cents)||!safeMoney(row.qty)||row.cents<0||row.qty<1)return -1;
      total+=row.cents*row.qty;
    }
    return total;
  }
  private ledger(wallet:Row|undefined,value:Profile){
    const id=value.id;
    const cents=value.cents;
    if(!validId(id)||!safeMoney(cents))return fail(400,'business_wallet_entry_invalid');
    const existing=this.db.prepare("SELECT 1 FROM wallet_ledger WHERE owner_id='user' AND id=?").get(id);
    if(existing)return fail(409,'business_wallet_entry_exists');
    if(cents<0&&this.balance(wallet)<-cents)return fail(409,'business_wallet_insufficient');
    if(!wallet){
      const date=new Date();
      const nextSalaryMonth=date.getFullYear()*12+date.getMonth()+(date.getDate()>5?1:0);
      wallet=this.put('wallet','user',null,{nextSalaryMonth});
      this.db.prepare("INSERT INTO wallet_ledger VALUES('user',0,?,'opening',?)").run(JSON.stringify({id:'opening',kind:'opening',cents:opening,createdAt:value.createdAt}),opening);
    }
    const next=this.db.prepare("SELECT COALESCE(MAX(ordinal),-1)+1 AS next FROM wallet_ledger WHERE owner_id='user'").get();
    this.db.prepare("INSERT INTO wallet_ledger VALUES('user',?,?,?,?)").run(Number(next?.next),JSON.stringify(value),id,cents);
    return this.put('wallet','user',null,JSON.parse(wallet.payload),wallet).revision;
  }
  private checkout(command:Checkout){
    const {id,domain,value,messages}=command;
    const role=command.role?this.profile(command.role):null;
    const amount=this.orderAmount(domain,value);
    if(!safeMoney(amount)||amount<0||this.get('order',id))return fail(409,'business_order_invalid');
    if(domain==='takeout'){
      if(command.cart!==undefined)return fail(400,'business_order_cart_invalid');
      if(!role||!messages.some(message=>message.value.deliveryOrderId===id&&message.value.author==='user'))
        return fail(400,'business_app_message_mismatch');
      if(!(value.payment==='self'&&value.status==='delivering'||value.payment==='proxy'&&value.status==='pending'))
        return fail(400,'business_order_state_conflict');
    }else if(value.recipientId!==(role===null?'user':'char:'+role)){
      return fail(400,'business_order_recipient_mismatch');
    }
    if(value.id!==undefined&&value.id!==id||value.roleId!==undefined&&value.roleId!==role)
      return fail(400,'business_order_identity_mismatch');
    if(domain==='shopping'&&!command.cart)return fail(400,'business_order_cart_required');
    const charge=domain==='shopping'||value.payment==='self';
    let walletRevision=command.walletRevision;
    if(charge){
      const wallet=this.row('wallet','user',walletRevision);
      walletRevision=this.ledger(wallet,{id:(domain==='shopping'?'shopping':'takeout')+':'+id,cents:-amount,
        kind:domain==='shopping'?'shopping':'takeout',title:value.shop??value.title??'',createdAt:value.createdAt,orderId:id});
    }
    if(command.cart){
      const cart=this.row('app','shopping',command.cart.revision);
      if(!cart)return fail(409,'business_order_cart_missing');
      const shopping=JSON.parse(cart.payload) as Profile;
      const selected=new Set(command.cart.ids);
      const cartRows=list(shopping.cart);
      const lines=list(value.lines);
      const selection=cartRows.filter((row):row is Profile=>record(row)&&typeof row.id==='string'&&selected.has(row.id));
      if(!selected.size||selection.length!==selected.size||JSON.stringify(canonical(selection.map(({selected,...line})=>line)))!==JSON.stringify(canonical(lines)))
        return fail(409,'business_order_cart_conflict');
      this.put('app','shopping',null,{...shopping,cart:cartRows.filter(row=>!selection.includes(row))},cart);
    }
    const ordinal=domain==='shopping'?Number(this.db.prepare("SELECT COALESCE(MIN(ordinal),0)-1 AS next FROM orders WHERE domain='shopping'").get()?.next):undefined;
    const order=this.put('order',id,role,{...value,id,...(role&&{roleId:role})},undefined,domain,ordinal);
    this.children('order_lines',id,list(domain==='shopping'?value.lines:value.items));
    if(messages.length&&!role)return fail(400,'business_app_message_mismatch');
    this.link(messages,role??undefined,domain==='shopping'?'shopOrderId':'deliveryOrderId',id,domain==='takeout');
    return {revision:order.revision,walletRevision};
  }
  private changeOrder(command:OrderChange){
    const {id,value,messages}=command;
    const old=this.row('order',id,command.revision);
    if(!old)return fail(404,'business_order_not_found');
    const previous=JSON.parse(old.payload) as Profile;
    const allowed=old.domain==='takeout'?['status','placedAt','arrivesAt','completedAt','notifiedAt','scheduleAt','scheduledAt','deliveredAt','deliverAt','review']:
      ['status','shippedAt','arrivesAt','notifiedAt'];
    if(Object.keys(value).some(key=>!allowed.includes(key)))return fail(400,'business_order_patch_invalid');
    const status=previous.status;
    const next=value.status??status;
    if(next!==status&&(old.domain==='takeout'
      ?!(status==='pending'&&(next==='delivering'||next==='declined')||status==='delivering'&&next==='completed')
      :!(status==='shipping'&&next==='arrived'||status==='shipped'&&next==='arrived')))
      return fail(409,'business_order_state_conflict');
    if(messages.length&&(old.domain==='takeout'?next===status:previous.notifiedAt!==undefined||value.notifiedAt===undefined))
      return fail(409,'business_order_state_conflict');
    if(messages.length&&!old.role_id)return fail(400,'business_app_message_mismatch');
    this.link(messages,old.role_id??undefined,old.domain==='shopping'?'shopOrderId':'deliveryOrderId',id,old.domain==='takeout');
    return {revision:this.put('order',id,old.role_id,{...previous,...value},old).revision};
  }
  orderNotes(ids:string[]){
    const rows=this.rows('note');
    const positions=new Map(ids.map((id,index)=>[id,index]));
    if(rows.length!==ids.length||positions.size!==ids.length||rows.some(row=>!positions.has(row.id)))
      return fail(409,'business_note_order_conflict');
    const update=this.db.prepare('UPDATE notes SET ordinal=? WHERE id=? AND deleted=0');
    for(const row of rows)if(row.ordinal!==positions.get(row.id))update.run(positions.get(row.id)!,row.id);
  }
  private edit(command:Edit){
    const {kind,id,value}=command;
    const old=this.row(kind,id,command.revision);
    const role=command.role?this.profile(command.role):null;
    if(old&&old.role_id!==role)return fail(409,'business_app_role_conflict');
    if(command.remove){
      if(!old||kind==='app')return fail(404,'business_app_not_found');
      this.db.prepare('UPDATE '+tables[kind]+' SET deleted=1,revision=revision+1 WHERE id=?').run(id);
      return {revision:old.revision+1};
    }
    if(kind==='note'&&!this.get('app','notes-present'))this.put('app','notes-present',null,true);
    if(kind==='app'&&!appFields.some(field=>field===id))return fail(400,'business_app_field_invalid');
    if(kind==='playlist'&&(role===null?id!=='musicImport':id!=='shared:'+role))return fail(400,'business_app_role_conflict');
    if(kind==='app'){
      if(role!==null)return fail(400,'business_app_role_conflict');
      return {revision:this.put(kind,id,null,appSnapshot(id,value),old).revision};
    }
    if(!record(value))return fail(400,'business_app_value_invalid');
    const patch={...JSON.parse(old?.payload??'{}'),...value};
    const cleaned=kind==='playlist'&&Array.isArray(patch.tracks)
      ?{...patch,tracks:patch.tracks.map((track:unknown)=>record(track)?trackSnapshot(track,role===null):track)}:patch;
    const row=this.put(kind,id,role,cleaned,old);
    if(kind==='playlist')this.children('playlist_entries',id,list(cleaned.tracks));
    if(kind==='worldbook'){
      this.children('worldbook_entries',id,list(cleaned.entries));
      this.bookRoles(id,list(cleaned.roles),value=>validId(value)?this.profile(value):null);
    }
    return {revision:row.revision};
  }
  read(){
    this.ready();
    this.db.exec('BEGIN');
    try{
      const wallet=this.rows('wallet')[0];
      const ledger=wallet?this.db.prepare('SELECT payload FROM wallet_ledger WHERE owner_id=? ORDER BY ordinal').all(wallet.id)
        .map(row=>JSON.parse(String(row.payload))):[];
      return {source:'sqlite',notes:this.rows('note').map(decode),worldbooks:this.rows('worldbook').map(decode),
        playlists:this.rows('playlist').map(decode),orders:this.rows('order').map(decode),apps:this.rows('app').map(decode),
        wallet:wallet?{...decode(wallet),ledger,balance:this.balance(wallet)}:null};
    }finally{this.db.exec('ROLLBACK');}
  }
  private settleSalary(revision:number){
    const wallet=this.row('wallet','user',revision);
    const now=new Date();
    const month=now.getFullYear()*12+now.getMonth();
    const due=month-(now.getDate()<5?1:0);
    const value:Profile=wallet?JSON.parse(wallet.payload):{nextSalaryMonth:month+(now.getDate()>5?1:0)};
    let cursor=value.nextSalaryMonth;
    if(!validSalaryCursor(cursor))return fail(409,'business_salary_cursor_missing');
    if(hasSalaryConflict(this.db))return fail(409,'business_salary_entry_conflict');
    if(wallet&&cursor>due)return {revision,paid:0};
    const saved=this.put('wallet','user',null,value,wallet);
    const insert=this.db.prepare("INSERT INTO wallet_ledger(owner_id,ordinal,payload,id,cents) VALUES('user',?,?,?,?) ON CONFLICT(owner_id,id) DO NOTHING");
    let ordinal=Number(this.db.prepare("SELECT COALESCE(MAX(ordinal),-1)+1 AS n FROM wallet_ledger WHERE owner_id='user'").get()?.n);
    if(!wallet)insert.run(ordinal++,JSON.stringify({id:'opening',kind:'opening',cents:opening,createdAt:now.getTime()}),'opening',opening);
    let paid=0;
    while(cursor<=due){
      const date=new Date(Math.floor(cursor/12),cursor%12,5);
      const id='salary:'+date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0')+'-05';
      const entry={id,kind:'salary',createdAt:date.getTime(),cents:600000};
      paid+=Number(insert.run(ordinal++,JSON.stringify(entry),id,entry.cents).changes);
      cursor++;
    }
    this.db.prepare("UPDATE wallets SET payload=? WHERE id='user'").run(JSON.stringify({...value,nextSalaryMonth:cursor}));
    return {revision:saved.revision,paid};
  }
  apply(operationId:string,command:AppCommand){
    this.ready();
    const digest=hash({scope:'remaining-apps',command});
    return this.transaction(()=>{
      const receipt=this.db.prepare('SELECT digest,result FROM operations WHERE id=?').get(operationId);
      if(receipt){
        if(receipt.digest!==digest)return fail(409,'business_operation_conflict');
        return {...JSON.parse(String(receipt.result)),replayed:true};
      }
      let result;
      if(command.action==='settle-salary')result=this.settleSalary(command.revision);
      else if(command.action==='checkout')result=this.checkout(command);
      else if(command.action==='order')result=this.changeOrder(command);
      else if(command.action==='edit')result=this.edit(command);
      else{
        const {value,messages}=command;
        const id=value.id;
        const cents=value.cents;
        if(!validId(id)||!safeMoney(cents)||cents===0||
          !id.startsWith('transfer:')||!validId(id.slice(9))||value.kind!=='transfer'||messages.length!==1)
          return fail(400,'business_wallet_entry_invalid');
        const role=messages[0]!.role;
        if((value.roleId!==undefined&&value.roleId!==role)||(value.role!==undefined&&value.role!==role)
          ||(cents>0&&!id.startsWith('transfer:char-gift:'+role+':')))
          return fail(400,'business_app_message_mismatch');
        if(messages.some(message=>message.value.transferId!==id.slice(id.indexOf(':')+1)
          ||message.value.transferCents!==Math.abs(cents)||message.value.kind!=='transfer'
          ||message.value.author!==(cents>0?'char':'user')))
          return fail(400,'business_app_message_mismatch');
        const revision=this.ledger(this.row('wallet','user',command.revision),value);
        this.link(messages,role);
        result={revision};
      }
      this.db.prepare('INSERT INTO operations VALUES(?,?,?)').run(operationId,digest,JSON.stringify(result));
      return {...result,replayed:false};
    });
  }
  import(digest:string,{data,roles}:AppPlan){
    const previous=this.db.prepare('SELECT apps_summary FROM imports WHERE digest=?').get(digest);
    if(typeof previous?.apps_summary==='string')return {summary:JSON.parse(previous.apps_summary),replayed:true};
    const summary={notes:0,worldbooks:0,playlists:0,orders:0,ledger:0,apps:0,issues:0};
    const issue=(code:string,value:unknown)=>{
      this.db.prepare("INSERT INTO import_issues VALUES(?,'remaining-apps',?,?,?)")
        .run(digest,summary.issues++,code,JSON.stringify(value));
    };
    for(const [key,kind] of [['notes','note'],['worldbooks','worldbook']] as const){
      const values=list(data[key]);
      values.forEach(value=>{if(!record(value))issue('invalid_'+kind,value);});
      for(const {id,ordinal,payload:value} of ordered(values,digest,kind)){
        let payload:Profile={...value,id};
        if(kind==='worldbook'&&Array.isArray(value.roles)){
          // Dropping an unresolved reference could turn a scoped book into a global book.
          const mapped=value.roles.map(role=>roleValue(roles,role));
          if(mapped.includes(null)){issue('unresolved_worldbook_role',value);continue;}
          payload={...payload,roles:mapped};
        }
        this.put(kind,id,null,payload,undefined,undefined,ordinal);
        if(kind==='worldbook'){
          this.children('worldbook_entries',id,list(payload.entries));
          this.bookRoles(id,list(payload.roles),value=>typeof value==='string'?value:null);
        }
        summary[key]++;
      }
    }
    const savePlaylist=(id:string,role:string|null,value:Profile)=>{
      const tracks=list(value.tracks).map(track=>record(track)?trackSnapshot(track,role===null):track);
      this.put('playlist',id,role,{...value,tracks});
      this.children('playlist_entries',id,tracks);
      summary.playlists++;
    };
    if(Array.isArray(data.musicImport))savePlaylist('musicImport',null,{tracks:data.musicImport});
    if(record(data.sharedMusicPlaylists)){
      for(const [key,value] of Object.entries(data.sharedMusicPlaylists)){
        const role=roleValue(roles,key);
        if(!role||!record(value)){issue('invalid_playlist_role',{key,value});continue;}
        savePlaylist('shared:'+role,role,value);
      }
    }
    if(Array.isArray(data.notes))this.put('app','notes-present',null,true);
    const shops=record(data.shopping)?list(data.shopping.orders):[];
    const keyed=record(data.deliveryOrders)?Object.entries(data.deliveryOrders):undefined;
    const takeout=keyed?keyed.map(([key,value])=>record(value)?{id:key,...value}:value):list(data.deliveryOrders);
    const deliveryKeys=new Map<string,{id:string;role:string|null}>();
    const selfOrders=new Set<string>();
    const user=record(data.user)?data.user:{};
    const selfNames=new Set(['User',user.nickname,user.name].filter(Boolean));
    const orders=[...shops,...takeout];
    orders.forEach(value=>{if(!record(value))issue('invalid_order',value);});
    const references=new Map<string,{id:string;role:string|null}[]>();
    const remember=(key:string,id:string,role:string|null)=>{
      const targets=references.get(key)??[];
      targets.push({id,role});
      references.set(key,targets);
    };
    for(const {id,ordinal,payload:value} of ordered(orders,digest,'order')){
      const domain=ordinal<shops.length?'shopping':'takeout';
      const role=roleValue(roles,value.roleId);
      if(value.roleId&&!role){issue('invalid_order_role',value);continue;}
      const sourceKey=keyed?.[ordinal-shops.length]?.[0];
      if(sourceKey!==undefined){
        deliveryKeys.set(sourceKey,{id,role});
        if(sourceKey!==value.id)issue('delivery_key_mapped',{sourceKey,original:value.id,id});
      }
      if(domain==='shopping'&&!role&&(value.recipientId==='user'||
        (!value.recipientId&&selfNames.has(value.recipient))))selfOrders.add(id);
      if(validId(value.id)){
        remember(domain+':'+value.id,id,role);
        if(value.id!==id)issue('order_id_remapped',{domain,original:value.id,id,ordinal});
      }
      this.put('order',id,role,{...value,id,...(role!==null&&{roleId:role})},undefined,domain,ordinal);
      this.children('order_lines',id,list(domain==='shopping'?value.lines:value.items));
      summary.orders++;
    }
    const cards=this.db.prepare(`SELECT id,role_id,payload FROM messages WHERE source_ordinal IS NOT NULL
      AND (json_type(payload,'$.shopOrderId')='text' OR json_type(payload,'$.deliveryOrderId')='text')`).all();
    for(const card of cards){
      const payload=JSON.parse(String(card.payload)) as Profile;
      let changed=false;
      for(const [field,domain] of [['shopOrderId','shopping'],['deliveryOrderId','takeout']] as const){
        const original=payload[field];
        if(!validId(original))continue;
        const sourceTarget=domain==='takeout'?deliveryKeys.get(original):undefined;
        const targets=sourceTarget?[sourceTarget]:domain==='takeout'&&record(data.deliveryOrders)&&Object.hasOwn(data.deliveryOrders,original)?[]:
          references.get(domain+':'+original)??[];
        // Keep the self-order link so the existing chat filter can hide it.
        if(targets.length===1&&selfOrders.has(targets[0]!.id))continue;
        const matches=targets.filter(target=>target.role===card.role_id);
        if(matches.length!==1){
          issue('ambiguous_order_card',{messageId:card.id,field,original,payload:{...payload}});
          delete payload[field];
          changed=true;
        }else if(matches[0]!.id!==original){
          payload[field]=matches[0]!.id;
          changed=true;
        }
      }
      if(changed)this.db.prepare('UPDATE messages SET payload=?,revision=revision+1 WHERE id=?').run(JSON.stringify(payload),card.id!);
    }
    if(record(data.wallet)){
      const {ledger,...wallet}=data.wallet;
      this.put('wallet','user',null,wallet);
      const values=list(ledger);
      for(const {id,ordinal,payload:value} of ordered(values,digest,'ledger')){
        if(!safeMoney(value.cents)){issue('invalid_wallet_amount',value);continue;}
        const entry:Profile={...value,id};
        const targets=validId(value.id)?references.get(value.id):undefined;
        if(targets?.length===1){
          const mapped=targets[0]!.id;
          if(value.id!==('shopping:'+mapped)&&value.id!==('takeout:'+mapped))entry.orderId=mapped;
        }else if(targets){
          issue('ambiguous_order_debit',value);
          delete entry.orderId;
        }
        this.db.prepare("INSERT INTO wallet_ledger VALUES('user',?,?,?,?)").run(ordinal,JSON.stringify(entry),id,value.cents);
        summary.ledger++;
      }
      const sum=this.balance(this.get('wallet','user'));
      if((typeof wallet.balance==='number'&&wallet.balance!==sum)||(typeof wallet.balanceCents==='number'&&wallet.balanceCents!==sum))
        issue('wallet_balance_mismatch',{wallet,computedCents:sum});
    }
    for(const key of appFields){
      if(data[key]===undefined)continue;
      this.put('app',key,null,appSnapshot(key,data[key]));
      summary.apps++;
    }
    this.db.prepare('UPDATE imports SET apps_summary=? WHERE digest=?').run(JSON.stringify(summary),digest);
    return {summary,replayed:false};
  }
}
