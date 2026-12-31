import type {DatabaseSync} from 'node:sqlite';
import {decodeRecord} from './library-import.ts';
import {fail} from '../contracts.ts';
import type {PageChange} from './page-routes.ts';
import {calendar} from '../core/daily-input.ts';
import {careAfterTask} from '../core/garden-write.ts';
import {isDeepStrictEqual} from 'node:util';

type Fields=Record<string,unknown>;
type Selection={name:string;row:Fields};
type Check=(value?:Fields)=>boolean;
export type RoleToolReceipt=((value:Fields)=>boolean)&{stage?:(changes:PageChange[])=>{verify:Check;commit:()=>void}};
const excerpt=(text:unknown,max:number)=>String(text??'').trim().slice(0,max).replace(/[\uD800-\uDBFF]$/u,'');
type CareEntry={who:string;task:string;at:number};
type Garden={
  active?:{species:string;slot:number;health:number;care:number;done:string;careSlots?:Record<string,number>;
    note?:{text?:string;task?:string;at?:number};careLog?:CareEntry[]};
  careHistory?:CareEntry[];
  journal?:Record<string,{count:number;harvest?:unknown;charNote?:string}>;lastAgentTurn?:string;agentTurns?:string[];
};

function record(db:DatabaseSync,domain:string,id:string,role:string){
  const row=db.prepare('SELECT revision,payload FROM app_records WHERE domain=? AND id=? AND role_id=? AND deleted=0').get(domain,id,role);
  if(row)return {revision:Number(row.revision),data:JSON.parse(String(row.payload))};
}

function userSource(db:DatabaseSync,role:string,turn:string){
  return db.prepare(`SELECT id,revision,source_ordinal,json_extract(payload,'$.text') AS text FROM messages
    WHERE role_id=? AND turn_id=? AND author='user' AND deleted=0 AND replaced_by_attempt IS NULL
    AND NOT coalesce(json_extract(payload,'$.revoked'),0)`).get(role,turn);
}

function keepsakeReceipt(db:DatabaseSync,role:string,turn:string,args:Fields){
  const original=userSource(db,role,turn);
  if(!original||typeof original.text!=='string')return ()=>false;
  const saved=()=>record(db,'keepsake',JSON.stringify([role,original.id]),role);
  const before=saved();
  return ()=>{
    const after=saved();
    return isDeepStrictEqual(original,userSource(db,role,turn))&&(!before||before.data.by==='user')&&
      !!after&&after.revision>(before?.revision??0)&&after.data.by===(before?'both':'char')&&
      after.data.text===original.text&&(!args.comment||after.data.charNote===args.comment);
  };
}

function readingReceipt(db:DatabaseSync,role:string,turn:string,args:Fields){
  const operation='char-bubble:'+turn;
  const books=db.prepare(`SELECT s.book_id,s.version_id,s.payload FROM reading_states s
    JOIN books b ON b.id=s.book_id WHERE s.char_id=? AND b.deleted=0`);
  // Narrow candidates in SQLite. Decode and check the operation field before trusting a match.
  const discussion=db.prepare(`SELECT s.book_id,s.version_id,s.payload,b.payload AS book,d.payload AS entry
    FROM reading_states s JOIN books b ON b.id=s.book_id JOIN reading_discussions d ON d.book_id=s.book_id
    WHERE s.char_id=? AND b.deleted=0 AND instr(d.payload,?)>0`);
  const matches=()=>discussion.all(role,operation).map(row=>({item:decodeRecord(String(row.entry)),row}))
    .filter(({item})=>item.operation===operation);
  const before=new Map(books.all(role).map(row=>[row.book_id,row])),prior=matches();
  return (value:Fields)=>{
    if(value.status==='unavailable')return true;
    const current=matches();
    if(current.length!==1||prior.length!==(value.status==='already_recorded'?1:0))return false;
    const {row,item}=current[0]!,old=before.get(row.book_id);
    if(!old||old.version_id!==row.version_id||item.charId!==role||item.question!==''||item.answer!==args.text||
       value.title!==excerpt(decodeRecord(String(row.book)).title,60))return false;
    return prior.length?isDeepStrictEqual(prior,current):
      item.anchor===decodeRecord(String(old.payload)).anchor&&item.anchor===decodeRecord(String(row.payload)).anchor;
  };
}

function linkedMessage(db:DatabaseSync,role:string,key:string,id:string,author='char',kind?:string){
  const row=db.prepare(`SELECT payload FROM messages WHERE role_id=? AND author=? AND deleted=0
    AND replaced_by_attempt IS NULL AND json_extract(payload,?)=? AND NOT coalesce(json_extract(payload,'$.revoked'),0)
    AND (? IS NULL OR json_extract(payload,'$.kind')=?)`).get(role,author,'$.'+key,id,kind??null,kind??null);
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

// Match the exact-name lookup used by uniqueNamedGift on the page.
const giftName=(text:unknown)=>String(text??'').normalize('NFKC').trim().toLocaleLowerCase();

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
    const instant=shop&&args.deliverNow===true;
    if((value.delivered===true)!==instant)return false;
    if(instant){
      const {createdAt,shippedAt,arrivesAt,notifiedAt}=order;
      if(!Number.isSafeInteger(createdAt)||createdAt<=0||shippedAt!==createdAt||arrivesAt!==createdAt||notifiedAt!==createdAt)return false;
    }else if(shop&&order.arrivesAt<=order.createdAt)return false;
    if(args.ref)return selected?.name==='browse_'+domain&&selected.row.cents===value.cents&&
      selected.row.title===excerpt(value.title,shop?55:40)&&(shop||selected.row.shop===excerpt(order.shop,40));
    if(name==='send_shopping_gift')return !!args.productName&&giftName(item.title)===giftName(args.productName);
    if(name==='send_takeout_gift')return !!args.dishName&&giftName(item.name)===giftName(args.dishName)&&
      (!args.shopName||giftName(order.shop)===giftName(args.shopName));
    return shop?item.id===args.product:item.name===dishes.get(String(args.dish));
  };
}

function gardenEffect(before:Garden,after:Garden,turn:string,args:Fields,value:Fields,zone?:string){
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
  let care=prior.care+1;
  if(zone&&after.careHistory!==undefined){
    const log=prior.careLog??[],history=before.careHistory??log;
    if(!Array.isArray(log)||!Array.isArray(history)||!Array.isArray(after.careHistory)||
       !after.careHistory.every(row=>Number.isSafeInteger(row?.at)&&row.at>=0&&row.at<=8640000000000000))return false;
    const entry=after.careHistory.at(-1);
    if(entry?.who!=='char'||entry.task!==task||entry.at!==plant.note?.at||plant.note.task!==task||
       !isDeepStrictEqual(after.careHistory,[...history,entry])||!isDeepStrictEqual(plant.careLog,[...log,entry]))return false;
    const local=calendar(zone);
    care=careAfterTask(prior.care,task,history,entry.at,time=>local(time).schedule);
  }
  return !prior.done&&prior.care<8&&plant.done==='char'&&plant.care===care&&plant.care===value.care&&
    plant.health===Math.min(100,prior.health+5)&&plant.health===value.health&&plant.note?.text===args.message;
}

function forumReceipt(db:DatabaseSync,role:string,turn:string,args:Fields,operation:string){
  const actor='char:'+role,action=String(args.action);
  const key=turn+'|'+JSON.stringify(Object.fromEntries(Object.entries(args).sort(([a],[b])=>a.localeCompare(b))));
  const saved=()=>{
    const row=db.prepare("SELECT payload FROM forum_actors WHERE kind='char' AND role_id=? AND id=?").get(role,actor);
    return row?JSON.parse(String(row.payload)):{};
  };
  const before=saved(),prior=before.operations?.[key];
  const previous=action==='refresh'?new Set(db.prepare('SELECT id FROM forum_posts').all().map(row=>row.id)):undefined;
  return (value:Fields)=>{
    const current=saved(),id=current.operations?.[key];
    if(value.status==='unavailable')return id===undefined;
    if(typeof id!=='string'||id!==(value.id??''))return false;
    if(value.status==='already_recorded'?id!==prior:prior!==undefined||!db.prepare('SELECT 1 FROM operations WHERE id=?').get(operation))return false;
    if(action==='share')return linkedMessage(db,role,'id',id)?.forumPostId===args.postId;
    if(action==='publish'||action==='reply'){
      const row=db.prepare('SELECT payload FROM forum_posts WHERE id=? AND actor_id=? AND parent_id IS ?')
        .get(id,actor,action==='reply'?String(args.postId):null);
      if(!row)return false;
      const post=JSON.parse(String(row.payload));
      return post.text===(args.text??'')&&post.location===args.location&&isDeepStrictEqual(post.poll?.options,args.poll);
    }
    if(action==='delete_own')return !db.prepare('SELECT 1 FROM forum_posts WHERE id=?').get(String(args.postId));
    if(action==='profile')return current.profile?.name===args.name&&current.profile.bio===args.bio&&
      current.profile.handle===(typeof args.handle==='string'?args.handle.toLowerCase():before.profile?.handle);
    if(action==='configure_feed')return isDeepStrictEqual(current.preferences,{
      posts:args.posts,comments:args.comments,countries:[...new Set(args.countries as string[])]});
    if(action==='refresh'){
      // The deduplication marker contains no post IDs. It cannot prove a refresh on its own.
      if(!Array.isArray(value.posts)||!value.posts.length||new Set(value.posts.map(p=>p.id)).size!==value.posts.length)return false;
      const read=db.prepare('SELECT payload FROM forum_posts WHERE id=? AND author_ref=? AND parent_id IS NULL');
      return value.posts.every(p=>{
        const row=!previous?.has(p.id)&&read.get(p.id,p.authorId);
        return !!row&&excerpt(JSON.parse(String(row.payload)).text,55)===p.text;
      });
    }
    const kind=({like:'likes',repost:'reposts',follow:'following',vote:'votes'} as Record<string,string>)[action];
    if(!kind)return false;
    const target=String(action==='follow'?args.authorId:args.postId);
    const edge=db.prepare(`SELECT payload,target_post_id FROM forum_edges
      WHERE owner_id=? AND kind=? AND target_ref=? AND ambiguous=0`).get(actor,kind,target);
    if(!edge)return args.enabled===false;
    const data=JSON.parse(String(edge.payload));
    if(action==='follow')return args.enabled===true&&data===true;
    return edge.target_post_id===target&&(action==='vote'?data===args.option:args.enabled===true&&Number.isSafeInteger(data)&&data>=0);
  };
}

function momentEffect(db:DatabaseSync,role:string,name:string,args:Fields,changes:PageChange[]):Check{
  const last=changes.at(-1);
  if(last?.type!=='moment')return ()=>false;
  const {id,action,commentId,expectedRevision}=last.body;
  const first=changes[0];
  // The page adapter may save the unchanged parent before appending a comment.
  if(changes.length!==1&&(changes.length!==2||first.type!=='moment'||first.body.action!=='save'||
      first.body.id!==id||first.body.expectedRevision+1!==expectedRevision))return ()=>false;
  const original=name==='draft_user_reply'?db.prepare('SELECT payload FROM moments WHERE id=? AND deleted=0').get(id):undefined;
  return ()=>{
    const post=db.prepare('SELECT payload,role_id FROM moments WHERE id=? AND revision=? AND deleted=0').get(id,expectedRevision+1);
    if(!post)return false;
    const saved=JSON.parse(String(post.payload)),{text,visibility,audience}=saved;
    if(name!=='draft_user_reply')return changes.length===1&&action==='save'&&expectedRevision===0&&text===args.text&&
      visibility==='public'&&post.role_id===(name==='publish_character_moment'?role:null);
    if(!original||!isDeepStrictEqual(saved,JSON.parse(String(original.payload)))||action!=='comment'||!commentId||!text||post.role_id!==role&&
       (visibility==='private'||visibility==='partial'&&!audience?.includes(role)))return false;
    return !!db.prepare(`SELECT 1 FROM moment_comments WHERE moment_id=? AND id=? AND role_id IS NULL
      AND deleted=0 AND json_extract(payload,'$.text')=?`).get(id,commentId,String(args.text));
  };
}

function pageEffect(db:DatabaseSync,role:string,name:string,args:Fields,changes:PageChange[],selected?:Selection):Check{
  if(name.includes('moment')||name==='draft_user_reply')return momentEffect(db,role,name,args,changes);
  const first=changes[0];
  if(first?.type!=='app'||changes.length!==1)return ()=>false;
  const cmd=first.body.command;
  if(cmd.action!=='order'&&cmd.action!=='edit')return ()=>false;
  const {id,revision}=cmd;
  const table=cmd.action==='order'?'orders':cmd.kind==='note'?'notes':cmd.kind==='playlist'?'shared_playlists':'app_records';
  const read=()=>db.prepare('SELECT revision,payload,role_id FROM '+table+' WHERE id=? AND deleted=0'+
    (table==='app_records'?" AND domain='remaining-app'":'')).get(id);
  const prior=read(),before=JSON.parse(String(prior?.payload??'{}'));
  const selectedRow=selected?.row;
  return value=>{
    const row=read();
    if(!row||row.revision!==revision+1)return false;
    const after=JSON.parse(String(row.payload));
    if(name==='change_chat_theme')return table==='app_records'&&id==='settings'&&!before.chatWallpaper&&
      isDeepStrictEqual(after,{...before,background:args.theme==='lilac'?'浅紫色':'暖杏色'});
    if(name==='manage_shared_music'){
      if(table!=='shared_playlists'||row.role_id!==role||!Array.isArray(after.tracks)||
        value&&(value.count!==after.tracks.length||value.title!==after.title))return false;
      if(args.action==='create'){
        if(prior||after.title!==args.title)return false;
        if(args.queueIndex===undefined)return after.tracks.length===0;
        const title=after.tracks[0]?.title;
        return after.tracks.length===1&&typeof title==='string'&&!!title.trim();
      }
      if(before.title!==after.title||!Array.isArray(before.tracks))return false;
      const tracks=after.tracks.slice(),index=args.action==='add'?before.tracks.length:Number(args.playlistIndex);
      if(!tracks[index]?.title)return false;
      if(args.action==='add')tracks.pop();
      else tracks[index]=before.tracks[index];
      return isDeepStrictEqual(tracks,before.tracks);
    }
    if(table==='notes'){
      if(!selectedRow||selected?.name!=='search_signed_notes'||before.authorRole!==role||!['chat','idle'].includes(before.source)||
         selectedRow.title!==excerpt(before.title,50)||selectedRow.excerpt!==excerpt(before.body,90))return false;
      if(name==='set_signed_note_star')return after.starred===args.starred&&after.body===before.body&&after.title===before.title;
      return name==='edit_signed_note'&&selectedRow.editable===true&&!before.signedAppends?.length&&before.updatedAt&&
        [before.createdAt,before.authorEditedAt].includes(before.updatedAt)&&after.authorEditedAt===after.updatedAt&&
        after.title===(args.title??before.title)&&after.body===args.text;
    }
    if(table!=='orders'||row.role_id!==role)return false;
    const proxy=name==='respond_takeout_proxy';
    const lines=proxy?before.items:before.lines;
    if(!Array.isArray(lines))return false;
    if(args.onlyPending!==true){
      if(!selectedRow||selected?.name!==(proxy?'read_takeout_orders':'read_shopping_orders'))return false;
      const title=lines.map(item=>proxy?item.name+' × '+item.quantity:item.title+' × '+item.qty).join('、');
      if(excerpt(title,54)!==selectedRow.title)return false;
      if(proxy)return before.payment==='proxy'&&before.status==='pending'&&selectedRow.status==='pending'&&
        selectedRow.cents===Math.round(before.total*100)&&!!linkedMessage(db,role,'deliveryOrderId',id,'user')&&
        after.status===(args.decision==='accept'?'delivering':'declined');
      if(selectedRow.sent!==true||selectedRow.arrival!==before.arrivesAt||
         selectedRow.cents!==lines.reduce((sum,item)=>sum+item.cents*item.qty,0))return false;
    }
    const notice=cmd.action==='order'&&cmd.messages.length===1?cmd.messages[0]:undefined;
    return name==='expedite_shopping_gift'&&before.payment==='character'&&before.recipientId==='user'&&before.notifiedAt===undefined&&
      Number.isSafeInteger(after.notifiedAt)&&after.notifiedAt>0&&after.notifiedAt===after.arrivesAt&&
      after.arrivesAt<before.arrivesAt&&after.arrivesAt<=Date.now()&&!!notice&&
      linkedMessage(db,role,'id',notice.id,'char','shopArrived')?.shopOrderId===id;
  };
}

function solePendingGift(db:DatabaseSync,role:string){
  const rows=db.prepare(`SELECT id,revision FROM orders WHERE domain='shopping' AND role_id=? AND deleted=0
    AND json_extract(payload,'$.roleId')=? AND coalesce(json_extract(payload,'$.role'),'') IN ('',?)
    AND json_extract(payload,'$.payment')='character' AND json_extract(payload,'$.recipientId')='user'
    AND json_type(payload,'$.notifiedAt') IS NULL AND json_type(payload,'$.arrivesAt')='integer'
    AND json_extract(payload,'$.arrivesAt') BETWEEN ? AND ? LIMIT 2`).all(role,role,role,Date.now()+1,Number.MAX_SAFE_INTEGER);
  return rows.length===1?rows[0]:undefined;
}

// Only a committed transaction can arm this check. Re-read it when the receipt arrives.
function pageReceipt(db:DatabaseSync,role:string,name:string,args:Fields,selected?:Selection):RoleToolReceipt{
  let saved:Check|undefined;
  const sole=name==='expedite_shopping_gift'&&args.onlyPending===true;
  const target=sole?solePendingGift(db,role):undefined;
  const receipt:RoleToolReceipt=value=>saved?value.status==='ok'&&saved(value):value.status==='unavailable';
  receipt.stage=changes=>{
    if(saved)return fail(409,'tool_result_invalid');
    if(sole){
      const first=changes[0],cmd=first?.type==='app'?first.body.command:undefined;
      if(!target||cmd?.action!=='order'||cmd.id!==target.id||cmd.revision!==target.revision||
         !isDeepStrictEqual(target,solePendingGift(db,role)))return fail(409,'tool_result_invalid');
    }
    const verify=pageEffect(db,role,name,args,changes,selected);
    return {verify,commit:()=>{saved=verify;}};
  };
  return receipt;
}

// Pin before sending the operation. A pre-existing match cannot prove this turn committed.
export function roleToolReceipt(db:DatabaseSync,account:boolean,role:string,turn:string,name:string,args:Fields,selected:Selection|undefined,operation:string,zone?:string):RoleToolReceipt|undefined{
  if(name==='create_signed_note'||name==='append_shared_note'){
    const append=name==='append_shared_note';
    const before=userSource(db,role,turn);
    return value=>{
      if(before?.source_ordinal!==null||!isDeepStrictEqual(before,userSource(db,role,turn)))return false;
      const row=db.prepare('SELECT payload FROM notes WHERE id=? AND deleted=0').get(String(value.noteId));
      if(!row)return false;
      const note=JSON.parse(String(row.payload)),mark=append?note.signedAppends?.at(-1):note;
      if(note.updatedAt!==value.updatedAt||mark?.sourceOperation!==operation||mark.sourceTurn!==turn||mark.authorRole!==role)return false;
      return append?note.body?.slice(mark.start,mark.end)===args.text:
        value.noteId===turn&&note.source==='chat'&&note.title===String(args.title).trim()&&note.body===String(args.text).trim();
    };
  }
  if(!account)return;
  if(name==='use_x_forum')return forumReceipt(db,role,turn,args,operation);
  if(['edit_signed_note','set_signed_note_star','respond_takeout_proxy','expedite_shopping_gift',
      'publish_character_moment','draft_user_moment','draft_user_reply','change_chat_theme'].includes(name)||
      name==='manage_shared_music'&&['create','add','replace'].includes(String(args.action)))return pageReceipt(db,role,name,args,selected);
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
        invitation.kind===(args.kind??'answer')&&invitation.question===args.question;
    }
    return gardenEffect(before.data.garden??{},after.data.garden??{},turn,args,value,zone);
  };
}
