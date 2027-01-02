(() => {
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const uuid=()=>crypto.randomUUID();
  const keyed=values=>new Map((values||[]).map(row=>[row.id,row]));
  const conflict=()=>{throw new Error('business_revision_conflict',{cause:'conflict'});};
  const entries=object=>Object.entries(object||{});
  const indexed=object=>entries(object).map(([id,value])=>({id,value}));
  const accountPage=()=>Boolean(globalThis.document?.querySelector?.('meta[name="snow-account"]'));
  // The page keeps these at the top level. Persist them in the account's revisioned settings row.
  const layoutKeys=['appOrder','desktopLayoutVersion','desktopPageCount','appIconStyles','cards'];
  // A background note can only prepend a signed visit and mirror it on the same plant.
  function gardenArrival(before,after){
    const role=before.coupleDesktopRoleId,space=role&&before.couples?.[role];
    const prior=space?.garden?.dream,garden=after.couples?.[role]?.garden,next=garden?.dream;
    if(!space?.acceptedAt||!prior?.enabled||!next?.lastVisit||next.lastVisit===prior.lastVisit||
      !Array.isArray(next.recent)||next.recent.length>12)return;
    const count=next.recent.findIndex(row=>same(row,prior.recent?.[0]));
    const added=next.recent.slice(0,count<0?next.recent.length:count);
    if(!added.length||added.some(entry=>!Number.isSafeInteger(entry?.at)||!same(entry.actions,['note'])||
      typeof entry.note!=='string'||!entry.note.trim()||entry.note.length>400)||
      !same(next.recent,[...added,...prior.recent||[]].slice(0,12)))return;
    const expected={...prior,lastVisit:next.lastVisit,recent:next.recent};
    if(prior.active)expected.active={...prior.active,notes:[...prior.active.notes||[],...added.reverse()].slice(-12)};
    // Preserve field order from SQLite when comparing existing fields.
    if(!same({...garden,dream:{...next,lastVisit:prior.lastVisit,recent:prior.recent,active:prior.active}},space.garden)||
      !same(expected.active,next.active))return;
    return {role,garden};
  }
  function pageSettings(data){
    if(!accountPage())return data.settings;
    const settings={...data.settings};
    for(const key of layoutKeys)if(data[key]!==undefined)settings[key]=data[key];
    return settings;
  }
  function diff(before,after,apply){
    const old=keyed(before),next=keyed(after);
    if(old.size!==(before||[]).length||next.size!==(after||[]).length)conflict();
    for(const [id,row] of next)if(!same(row,old.get(id)))apply(id,row,old.get(id));
    for(const [id,row] of old)if(!next.has(id))apply(id,undefined,row);
  }
  // A plan and its publication are one decision. Merging two pages' drafts can
  // overwrite a confirmed plan or publish it twice under different note IDs.
  function checkTimedEdits(before,after,latest){
    const unchanged=data=>same(before.desktopNotePlan,data.desktopNotePlan)&&same(before.desktopNotes,data.desktopNotes);
    if(!unchanged(after)&&!unchanged(latest))conflict();
    for(const id of new Set([...Object.keys(before.couples||{}),...Object.keys(after.couples||{})])){
      const prior=before.couples?.[id]?.invitation;
      if(!same(prior,after.couples?.[id]?.invitation)&&
        (!same(prior,latest.couples?.[id]?.invitation)||before.togetherRoleId!==latest.togetherRoleId))conflict();
    }
  }
  // Apply only local edits to a newer account revision. Keep independent remote edits.
  function mergeEdits(before,after,latest){
    if(same(before,after))return latest;
    if(same(before,latest)||same(after,latest))return after;
    if([before,after,latest].every(v=>v&&typeof v==='object'&&!Array.isArray(v))){
      const out={...latest};
      for(const k of new Set([...Object.keys(before),...Object.keys(after)])){
        if(same(before[k],after[k]))continue;
        if(!Object.hasOwn(after,k))delete out[k];
        else Object.defineProperty(out,k,{enumerable:true,writable:true,configurable:true,
          value:mergeEdits(before[k],after[k],latest[k])});
      }
      return out;
    }
    if([before,after,latest].every(Array.isArray)){
      if([before,after,latest].every(v=>v.every(row=>row&&typeof row.id==='string'))){
        const prior=keyed(before),result=keyed(latest),next=keyed(after);
        for(const id of prior.keys())if(!next.has(id))result.delete(id);
        for(const [id,row] of next){
          if(same(row,prior.get(id)))continue;
          if(prior.has(id)&&!result.has(id))conflict();
          result.set(id,mergeEdits(prior.get(id),row,result.get(id)));
        }
        return Array.from(result.values());
      }
      if(before.length===after.length&&latest.length===after.length)
        return after.map((v,i)=>mergeEdits(before[i],v,latest[i]));
    }
    return after;
  }
  // A stale tab can be adding the first batch, with no array in its baseline.
  // Keep store indices stable and put the newest recommendations first.
  function mergePageEdits(before,after,latest){
    // A missing list carries no deletion intent. Two pages must not create
    // different notes with the same new ID, even when earlier notes exist.
    if(Array.isArray(after.notes)&&latest.notes?.length&&!same(before.notes,after.notes)){
      if(before.notes===undefined)before={...before,notes:[]};
      const prior=keyed(before.notes),incoming=keyed(latest.notes);
      if(!latest.notes.every(n=>typeof n?.id==='string')||
        after.notes.some(n=>typeof n?.id!=='string'||!prior.has(n.id)&&incoming.has(n.id)&&!same(incoming.get(n.id),n)))conflict();
    }
    if(!before.shopping&&after.shopping&&latest.shopping){
      // Opening Shopping for the first time supplies empty defaults, not a cart deletion.
      before={...before,shopping:{cart:[],orders:[],addresses:{},recommendations:{}}};
    }
    if(after.forum&&latest.forum){
      // Two tabs can both open the initial timeline before either has saved it.
      // The seed is not an edit. Keep remote additions and respect deleted seed posts.
      if(!before.forum){
        // Either first edit can be a deletion. Reconstruct seed IDs from both
        // views, preferring local seed timestamps so opening isn't an edit.
        const seed=keyed(latest.forum.posts.filter(post=>post.demo));
        for(const post of after.forum.posts)if(post.demo)seed.set(post.id,post);
        before={...before,forum:{posts:[...seed.values()],following:['snow-studio'],likes:{},reposts:{},profile:{}}};
      }
      if(!before.forum.people&&after.forum.people&&latest.forum.people)
        before={...before,forum:{...before.forum,people:{}}};
    }
    const merged=mergeEdits(before,after,latest);
    if(merged===latest||merged===after)return merged;
    const old=before.generatedDeliveryShops??[],stores=after.generatedDeliveryShops;
    if(stores?.length>old.length&&same(stores.slice(0,old.length),old)){
      const saved=latest.generatedDeliveryShops??[],names=new Set(saved.map(s=>s.name));
      merged.generatedDeliveryShops=[...saved,...stores.slice(old.length).filter(s=>!names.has(s.name))];
    }
    const shop=after.shopping,current=latest.shopping;
    if(shop&&current&&merged.shopping&&merged.shopping!==current){
      const picks=current.recommendations??{};
      for(const [role,items] of entries(shop.recommendations)){
        const prior=before.shopping?.recommendations?.[role]??[];
        if(!Array.isArray(items)||!Array.isArray(prior)||!Array.isArray(picks[role]))continue;
        const added=items.length-prior.length;
        if(added<=0||!same(items.slice(added),prior))continue;
        const ids=new Set(picks[role].map(row=>row.id));
        merged.shopping.recommendations={...merged.shopping.recommendations,
          [role]:[...items.slice(0,added).filter(row=>!ids.has(row.id)),...picks[role]]};
      }
      if(shop.images&&current.images&&!before.shopping?.images)
        merged.shopping.images={...current.images,...shop.images};
    }
    return merged;
  }
  function normalizeShopping(data){
    if(data.shopping){
      data.shopping.cart??=[];
      data.shopping.addresses??={};
      data.shopping.recommendations??={};
    }
  }
  const inspectionFields=['inspectedPhones','inspectLikes','inspectCards','inspectSent','reelSaves'];
  async function load(client,signal,windows,inspectionLoaded=false){
    const desktop=!!windows&&!inspectionLoaded;
    const mode={source:'sqlite'};
    const account=accountPage();
    const chat=client.conversationStore(mode);
    const life=client.characterLifeStore(mode);
    const social=client.socialStore(mode);
    const apps=client.remainingAppsStore(mode);
    const library=client.libraryStore(mode);
    // Callers verify the same generation and sequence before and after this snapshot.
    const [profiles,socialRows,appRows,shared]=await Promise.all([
      client.profileStore(mode).read(signal),social.read(undefined,signal,desktop),apps.read(signal,desktop),life.read(undefined,{signal})
    ]);
    const collections=shared.collections;
    const data={...apps.project(appRows),...social.project(socialRows),user:profiles.user?.profile,
      roles:[],messages:[],callHistory:[],events:life.projectEvents(shared),
      desktopNotes:collections['desktop-note'].map(row=>({...row.payload,id:row.id})),
      date:collections['relationship-date'][0]?.payload.date,desktopNotePlan:collections['desktop-note-plan'][0]?.payload,
      habitCheckins:Object.fromEntries(collections['habit-checkin'].map(row=>[row.id,row.payload])),habitWakeups:{}};
    normalizeShopping(data);
    data.settings={...data.settings};
    if(account){
      for(const key of layoutKeys)if(Object.hasOwn(data.settings,key)){
        data[key]=data.settings[key];
        delete data.settings[key];
      }
      // Establish the visible defaults before taking the local edit baseline. Otherwise the
      // legacy fallback cards in an untouched tab look like an edit to a newer layout.
      data.cards??=['ourDays','recent','board'];
      data.appIconStyles??={};
      data.settings.desktopCardHeights??={};
      // Treat a legacy pair's English face as the baseline, not a Chinese-only edit in a stale tab.
      data.settings.englishFont??=globalThis.phoneEnglishFont(data.settings);
    }
    data.settings.dailyGenAttempts={};
    const messages=[],daily=new Map(),historyOnly=new Set(),archivedCounts=new Map();
    const bulk=account&&chat.bulkMessagePages===true;
    const first={limit:100,signal},messagePage=bulk?{limit:2000,signal}:first;
    // Keep cursors sequential within each role. Read independent roles together, then
    // assemble in profile order regardless of which response arrived first.
    async function pages(role,group,options){
      const result=await chat[group](role,options);
      let next=result.next;
      while(next){
        const page=await chat[group](role,{...options,after:next});
        result.items.push(...page.items);
        next=page.next;
      }
      return result;
    }
    const ranges=new Map();
    async function readMessages(id){
      if(!account||!chat.recentMessages||!windows)return pages(id,'messages',messagePage);
      const prior=windows.get(id);
      // Re-read through the actual delivered boundary, even when its row was deleted.
      // A refresh must never consume an older page on behalf of the reader.
      const options={...first,through:prior?.after??undefined};
      const result=await chat.recentMessages(id,options);
      let batch=result;
      while(prior&&batch.next){
        batch=await chat.recentMessages(id,{...options,after:batch.next});
        result.items.unshift(...batch.items);
      }
      ranges.set(id,{...prior,after:prior?prior.after:batch.next,ids:result.items.map(row=>row.id),
        remembered:result.remembered,opened:prior?prior.opened:true});
      return result;
    }
    const reads=new Array(profiles.roles.length);
    let index=0;
    async function readRoles(){
      while(index<profiles.roles.length){
        const position=index++,id=profiles.roles[position].id;
        const prior=windows?.get(id);
        if(windows&&chat.desktopRole&&!prior?.opened){
          const {details,messages,hasCalls}=await chat.desktopRole(id,signal);
          const ids=messages.items.map(row=>row.id);
          if(!prior||!prior.after&&!messages.next||prior.after?.id===messages.next?.id){
            ranges.set(id,{after:messages.next,ids,hasCalls,diaries:details.collections.diary.length===2});
            reads[position]=[details,messages,{items:[]}];
          }else{
            reads[position]=[details,await readMessages(id),{items:[]}];
            Object.assign(ranges.get(id),{hasCalls,diaries:details.collections.diary.length===2});
          }
          continue;
        }
        reads[position]=await Promise.all([
          life.read(id,{signal}),readMessages(id),pages(id,'calls',first)
        ]);
      }
    }
    await Promise.all(Array.from({length:Math.min(bulk?3:1,reads.length)},readRoles));
    for(const [position,role] of profiles.roles.entries()){
      const [details,firstMessages,firstCalls]=reads[position];
      daily.set(role.id,details.collections);
      const char=life.projectRole(role.profile,details);
      char.chatDaily.diaries=details.collections.diary.map(row=>({...row.payload,id:row.id}));
      data.roles.push(char);
      for(const row of details.collections['habit-wakeup'])data.habitWakeups[row.id]=row.payload;
      for(const row of details.collections['daily-attempt'])data.settings.dailyGenAttempts[row.id]=row.payload;
      // The server selects archive context separately. Imported rows stay outside editable state.
      if(account&&Number.isSafeInteger(firstMessages.archivedCount)&&firstMessages.archivedCount>0)
        archivedCounts.set(role.id,firstMessages.archivedCount);
      for(const row of firstMessages.items){
        if(account&&row.historyOnly)conflict();
        if(row.historyOnly)historyOnly.add(JSON.stringify([role.id,row.id]));
        messages.push(row);
        data.messages.push({...row.profile,id:row.id,role:role.id});
      }
      for(const row of firstCalls.items){
        if(row.historyOnly)for(const turn of row.turns)historyOnly.add(JSON.stringify([role.id,turn.id]));
        data.callHistory.push({...row.profile,id:row.id,role:role.id,turns:row.turns.map(turn=>({...turn.profile,id:turn.id}))});
      }
    }
    return {data,profiles,messages,historyOnly,archivedCounts,daily,collections,socialRows,appRows,library,ranges:windows&&ranges};
  }
  function plan(view,before,after,delivery,toolOperation){
    const changes=[];
    const add=(type,body)=>changes.push({type,body:{...body,operationId:uuid()}});
    const app=command=>add('app',{command});
    const edit=(kind,id,value,rows,role)=>app({action:'edit',kind,id,role,revision:rows?.findLast(row=>row.id===id)?.revision??0,
      value:value??{},remove:value===undefined});
    const life=(domain,role,id,payload,rows)=>add('life',{changes:[{domain,id,role,expectedRevision:rows?.findLast(row=>row.id===id)?.revision??0,
      action:payload===undefined?'delete':'save',payload}]});
    const {profiles,collections,daily,socialRows,appRows}=view;
    if(appRows.inspectionSummary&&inspectionFields.some(key=>!same(before[key],after[key])))conflict();
    if(!same(before.user,after.user))add('profile',{kind:'user',id:'user',expectedRevision:profiles.user?.revision??0,profile:after.user});
    diff(before.roles,after.roles,(id,value,old)=>{
      if(!value)conflict();
      const {chatDaily,...profile}=value;
      const {chatDaily:priorDaily,...previous}=old||{};
      if(!same(previous,profile))add('profile',{kind:'char',id,expectedRevision:profiles.roles?.findLast(row=>row.id===id)?.revision??0,profile});
      if(!same(priorDaily?.schedule,chatDaily?.schedule))life('schedule',id,id,chatDaily?.schedule,daily.get(id)?.schedule);
      diff(priorDaily?.diaries,chatDaily?.diaries,(key,row)=>life('diary',id,key,row,daily.get(id)?.diary));
    });
    for(const [key,domain] of [['events','calendar'],['desktopNotes','desktop-note']]){
      diff(before[key],after[key],(id,value,old)=>{
        const item=value||old;
        life(domain,(domain==='calendar'?item.role:item.roleId)||null,id,value,collections[domain]);
      });
    }
    if(before.date!==after.date)life('relationship-date',null,'date',{date:after.date},collections['relationship-date']);
    if(!same(before.desktopNotePlan,after.desktopNotePlan))life('desktop-note-plan',(after.desktopNotePlan||before.desktopNotePlan).roleId,
      'plan',after.desktopNotePlan??undefined,collections['desktop-note-plan']);
    for(const [key,domain] of [['habitCheckins','habit-checkin'],['habitWakeups','habit-wakeup'],['dailyGenAttempts','daily-attempt']]){
      const field=state=>key==='dailyGenAttempts'?state.settings[key]:state[key];
      diff(indexed(field(before)),indexed(field(after)),(id,row)=>{
        const role=key==='habitCheckins'?null:key==='habitWakeups'?id:id.split('|')[0];
        life(domain,role,id,row?.value,role?daily.get(role)?.[domain]:collections[domain]);
      });
    }
    for(const [key,kind] of [['notes','note'],['worldbooks','worldbook']]){
      diff(before[key],after[key],(id,value)=>edit(kind,id,value,appRows[key]));
    }
    const order=rows=>(rows||[]).map(row=>row.id);
    const ids=order(after.notes);
    if(!same(order(before.notes),ids))add('note-order',{ids});
    const previous=pageSettings(before),settings=pageSettings(after);
    if(settings!==undefined&&!same(previous,settings)){
      let value=settings;
      if(toolOperation){
        // A confirmed theme changes only the background. Display defaults are not saved preferences.
        const saved=appRows.apps?.findLast(row=>row.id==='settings')?.value;
        if(!saved||saved.chatWallpaper||!same({...previous,background:undefined},{...settings,background:undefined}))conflict();
        value={...saved,background:settings.background};
      }
      edit('app','settings',value,appRows.apps);
    }
    for(const key of ['note','inspectedPhones','inspectCards','inspectLikes','inspectSent','deliveryNames','generatedDeliveryShops']){
      if(!same(before[key],after[key])&&after[key]!==undefined)edit('app',key,after[key],appRows.apps);
    }
    if(!same(before.musicImport,after.musicImport))edit('playlist','musicImport',{tracks:after.musicImport},appRows.playlists);
    diff(indexed(before.sharedMusicPlaylists),indexed(after.sharedMusicPlaylists),(role,row)=>
      edit('playlist','shared:'+role,row?.value,appRows.playlists,role));
    if(!same(before.forum,after.forum))add('forum',{expectedRevision:socialRows.forum?.revision??0,value:after.forum});
    diff(before.posts,after.posts,(id,value,old)=>{
      let revision=socialRows.moments?.findLast(row=>row.id===id)?.revision??0;
      const save=command=>add('moment',{...command,id,expectedRevision:revision++});
      if(!value)return save({action:'delete'});
      const {comments,...post}=value;
      save({action:'save',value:post});
      diff(old?.comments,comments,(commentId,comment,existing)=>{
        if(existing&&comment)conflict();
        save({action:comment?'comment':'remove-comment',commentId,role:comment?.author||undefined,
          parentId:comment?.replyTo||undefined,value:comment});
      });
    });
    const interaction=(domain,id,role,value,row)=>add('interaction',{domain,id,role,value,remove:value===undefined,expectedRevision:row?.revision??0});
    diff(indexed(before.couples),indexed(after.couples),(role,item,old)=>{
      const {keepsakes,...value}=item?.value||{};
      interaction('couple',role,role,item?value:undefined,socialRows.couples?.findLast(row=>row.id===role));
      diff(indexed(old?.value.keepsakes),indexed(keepsakes),(id,row)=>interaction('keepsake',id,role,row?.value,
        socialRows.keepsakes.find(entry=>entry.role===role&&entry.id===id)||
        socialRows.removedKeepsakes?.find(entry=>entry.role===role&&entry.id===id)));
    });
    diff(indexed(before.reelSaves),indexed(after.reelSaves),(id,row)=>
      interaction('reel-save',id,null,row?{saved:row.value}:undefined,socialRows.reels?.findLast(item=>item.id===id)));
    if(before.togetherRoleId!==after.togetherRoleId||before.coupleDesktopRoleId!==after.coupleDesktopRoleId)
      interaction('social-settings','selection',null,{togetherRoleId:after.togetherRoleId,coupleDesktopRoleId:after.coupleDesktopRoleId},socialRows.settings);
    const prior=keyed(view.messages);
    const linked=new Set();
    const links=predicate=>after.messages.filter(row=>!prior.has(row.id)&&predicate(row)).map(value=>{
      linked.add(value.id);
      return {id:value.id,role:value.role,value};
    });
    let walletRevision=appRows.wallet?.revision??0;
    const oldLedger=before.wallet?.ledger||[],ledger=after.wallet?.ledger||[];
    if(!same(oldLedger,ledger.slice(0,oldLedger.length)))conflict();
    const fresh=ledger.slice(oldLedger.length);
    if(fresh.some(entry=>['opening','salary'].includes(entry.kind))||before.wallet?.nextSalaryMonth!==after.wallet?.nextSalaryMonth)
      app({action:'settle-salary',revision:walletRevision++});
    let checkedOut=false;
    for(const domain of ['shopping','takeout']){
      const list=state=>domain==='shopping'?state.shopping?.orders:Object.values(state.deliveryOrders||{});
      const field=domain==='shopping'?'shopOrderId':'deliveryOrderId';
      diff(list(before),list(after),(id,value,old)=>{
        if(!value)conflict();
        const messages=links(row=>row[field]===id);
        if(old){
          const patch=Object.fromEntries(entries(value).filter(([key,item])=>!same(item,old[key])));
          app({action:'order',id,revision:appRows.orders.findLast(row=>row.id===id).revision,value:patch,messages});
        }else{
          const command={action:'checkout',id,role:value.roleId,domain,value,walletRevision,messages};
          if(domain==='shopping'&&value.payment!=='character'){
            checkedOut=true;
            command.cart={revision:appRows.apps.findLast(row=>row.id==='shopping').revision,ids:value.lines.map(line=>line.id)};
          }
          if(value.payment!=='character'&&(domain==='shopping'||value.payment==='self'))walletRevision++;
          app(command);
        }
      });
    }
    const cart=state=>{const value={...state.shopping};delete value.orders;return value;};
    if(!checkedOut&&!same(cart(before),cart(after)))edit('app','shopping',cart(after),appRows.apps);
    for(const entry of fresh)if(entry.kind==='transfer')app({action:'ledger',revision:walletRevision++,value:entry,
      messages:links(row=>row.transferId===entry.id.slice('transfer:'.length))});
    const reference=row=>({id:row.id,revision:prior.get(row.id)?.revision});
    const stored=profile=>{
      if(!profile.quotePreviews)return profile;
      const copy={...profile};
      delete copy.quotePreviews;
      return copy;
    };
    if(delivery){
      const {role,source,attemptId,receipt,withdraw,replaces}=delivery;
      const sourceRow=prior.get(source);
      if(!sourceRow||sourceRow.role!==role||sourceRow.profile.revoked)conflict();
      const messages=after.messages.filter(m=>m.role===role&&m.author==='char'&&m.attemptId===attemptId)
        .map(m=>({id:m.id,profile:stored(m)}));
      for(const item of [...messages,...withdraw,...replaces])linked.add(item.id);
      add('messages',{role,command:{action:'agent-reply',receipt,source:reference(sourceRow),messages,
        withdraw,...(replaces.length?{replaces:replaces.map(reference)}:{})}});
    }
    const withdrawals=new Map();
    for(const m of after.messages){
      if(!m.revoked||linked.has(m.id)||prior.get(m.id)?.profile.revoked)continue;
      if(m.author!=='user'||!prior.has(m.id))conflict();
      if(!withdrawals.has(m.role))withdrawals.set(m.role,[]);
      withdrawals.get(m.role).push(reference(m));
      linked.add(m.id);
    }
    for(const [role,targets] of withdrawals)add('messages',{role,command:{action:'withdraw',targets}});
    for(const row of after.messages){
      if(linked.has(row.id)||row.author!=='char'||!row.turnId||!row.attemptId)continue;
      const original=prior.get(row.id)?.profile;
      if(original?.attemptId===row.attemptId)continue;
      const matches=item=>item.role===row.role&&item.turnId===row.turnId;
      const source=before.messages.find(item=>matches(item)&&item.author==='user');
      if(!source)continue;
      const group=after.messages.filter(item=>matches(item)&&item.author==='char'&&item.attemptId===row.attemptId);
      const messages=group.map(profile=>({id:profile.id,profile:stored(profile)}));
      const old=original?before.messages.filter(item=>item.id===row.id||
        (item.role===row.role&&item.author==='char'&&(original.deliveryId&&item.deliveryId===original.deliveryId||
          original.attemptId&&item.attemptId===original.attemptId))):[];
      for(const item of [...group,...old])linked.add(item.id);
      add('messages',{role:row.role,command:{source:reference(source),messages,...(old.length?
        {action:'regenerate',replaces:old.map(reference)}:{action:'append'})}});
    }
    const deliveries=new Map();
    for(const row of after.messages){
      if(!row.deliveryId||prior.has(row.id)||linked.has(row.id))continue;
      if(!deliveries.has(row.deliveryId))deliveries.set(row.deliveryId,[]);
      deliveries.get(row.deliveryId).push({id:row.id,profile:stored(row)});
      linked.add(row.id);
    }
    for(const messages of deliveries.values())
      add('messages',{role:messages[0].profile.role,command:{action:'append',messages}});
    diff(before.messages,after.messages,(id,value,old)=>{
      if(linked.has(id))return;
      const role=(value||old).role;
      const target={id,revision:prior.get(id)?.revision};
      if(!old)add('messages',{role,command:{action:'append',messages:[{id,profile:stored(value)}]}});
      else if(!value)add('messages',{role,command:{action:'delete',target}});
      else{
        const patch=Object.fromEntries(entries(stored(value)).filter(([key,item])=>!same(item,old[key])));
        const fields=Object.keys(patch).length;
        if(!fields)return;
        if(old.author==='user'&&!old.turnId&&patch.turnId&&fields===1)
          add('turn',{role,target,turnId:patch.turnId});
        else add('messages',{role,command:{action:'edit',target,patch}});
      }
    });
    diff(before.callHistory,after.callHistory,(id,value,old)=>{
      if(!value||old)conflict();
      const {turns,...profile}=value;
      add('call',{id,role:value.role,profile,turns:(turns||[]).map(row=>({id:row.id||uuid(),profile:row}))});
    });
    return changes;
  }
  // The reference ID identifies a field, not its contents. Validate the bytes against the
  // authenticated reference after a new page snapshot, even when the URL didn't change.
  function pageMedia(generation,library,signal,sequence){
    // Clearing one character also rotates the account generation. Preserve unrelated
    // originals in this account only, subject to reference and digest checks on read.
    const user=document.querySelector('meta[name="snow-account"]')?.content;
    const name='snow.media.v1.'+(user||'local.'+generation);
    const entries=new Map(),pins=new Map();
    let bytes=0,closed=false,connection,pruneOnCommit=Boolean(user);
    const marker=value=>typeof value==='string'&&/^(?:snow-phone|nellie)-media:([a-f0-9]{64})$/.exec(value)?.[1];
    const clip=m=>m.recording||m.generatedVoice||m.savedVoice?.audio;
    function discard(id){
      const entry=entries.get(id);
      if(!entry)return;
      entries.delete(id);
      if(entry.url)URL.revokeObjectURL(entry.url);
      bytes-=entry.blob?.size||0;
    }
    function close(){
      closed=true;
      connection?.then(db=>db.close()).catch(()=>{});
      for(const id of entries.keys())discard(id);
    }
    signal.addEventListener('abort',close,{once:true});
    globalThis.addEventListener('snow-account-closed',()=>{
      close();
      try{indexedDB.deleteDatabase(name);}catch{/* No local storage permission. */}
    },{once:true,signal});
    async function disk(mode,action,create=false){
      if(closed)return;
      try{
        // Opening even a readonly transaction creates a database if the name is absent.
        if(!connection&&!create&&indexedDB.databases){
          if(!(await indexedDB.databases()).some(db=>db.name===name)||closed)return;
        }
        connection??=new Promise((resolve,reject)=>{
          const request=indexedDB.open(name,1);
          request.onupgradeneeded=()=>{
            if(create)request.result.createObjectStore('files');
            else request.transaction.abort();
          };
          request.onerror=()=>{connection=undefined;reject(request.error);};
          request.onsuccess=()=>{
            const db=request.result;
            db.onversionchange=()=>{db.close();close();};
            resolve(db);
          };
        });
        const db=await connection;
        if(closed)return;
        return await new Promise((resolve,reject)=>{
          const tx=db.transaction('files',mode);
          const request=action(tx.objectStore('files'));
          tx.oncomplete=()=>resolve(request?.result);
          tx.onabort=()=>reject(tx.error);
        });
      }catch{/* Storage may be disabled or full. Use the authenticated original. */}
    }
    async function persist(id,blob,digest){
      const pin=pins.get(id);
      if(!pin||closed)return;
      // A regenerated picture can have the same message ID as its saved original.
      if(pin!==id){
        try{if((await library.reference(pin,signal)).digest!==digest)return;}catch{return;}
      }
      if(!closed&&pins.get(id)===pin)
        await disk('readwrite',store=>store.put({digest,blob},pin),true);
    }
    function sync(data,{committed=false,clearRole}={}){
      const previous=new Set(pins.values());
      pins.clear();
      for(const [role,space] of Object.entries(data.couples||{})){
        if(role===clearRole)continue;
        for(const saved of Object.values(space?.keepsakes||{})){
          if(!['user','both'].includes(saved?.by))continue;
          for(const id of [marker(saved.photo),marker(saved.audio?.base64)])if(id)pins.set(id,id);
        }
      }
      for(const m of data.messages){
        if(m.revoked||clearRole&&m.role===clearRole)continue;
        const saved=data.couples?.[m.role]?.keepsakes?.[m.id];
        const photo=marker(m.photo),voice=marker(clip(m)?.base64);
        if(voice&&m.savedVoice)pins.set(voice,voice);
        if(saved&&['user','both'].includes(saved.by)){
          if(photo&&marker(saved.photo))pins.set(photo,marker(saved.photo));
          if(voice&&!m.savedVoice&&marker(saved.audio?.base64))pins.set(voice,marker(saved.audio.base64));
        }
      }
      // Read-only snapshots change which pins are valid, never the stored files.
      // Only a confirmed pin change can reconcile stale files from another device.
      const active=new Set(pins.values());
      const sameSize=previous.size===active.size;
      for(const pin of active)previous.delete(pin);
      if(sameSize&&!previous.size)return;
      if(!committed&&!clearRole){
        if(previous.size)pruneOnCommit=true;
        return;
      }
      if(committed&&pruneOnCommit){
        pruneOnCommit=false;
        return disk('readwrite',store=>{
          const keys=store.getAllKeys();
          keys.onsuccess=()=>{for(const key of keys.result)if(!active.has(key))store.delete(key);};
        });
      }
      if(previous.size)return disk('readwrite',store=>{
        for(const id of previous)store.delete(id);
      });
    }
    async function read(id,old){
      const pin=pins.get(id);
      if(pin||old?.digest){
        const ref=await library.reference(id,signal);
        if(!ref.digest||ref.state!=='published')throw Error('business_media_missing');
        if(old?.digest===ref.digest)return {blob:old.blob,digest:old.digest};
        if(pin){
          const record=await disk('readonly',store=>store.get(pin));
          if(record?.digest===ref.digest&&record.blob instanceof Blob)return record;
        }
      }
      const response=await library.media(id,{signal});
      const blob=await response.blob(),digest=response.headers.get('ETag')?.replaceAll('"','');
      return {blob,digest};
    }
    async function get(id){
      if(!id||closed)throw Error('business_media_invalid');
      const old=entries.get(id),version=sequence();
      if(old?.version===version){
        entries.delete(id);entries.set(id,old);
        return old.pending;
      }
      discard(id);
      const entry={version};
      entries.set(id,entry);
      entry.pending=read(id,old).then(result=>{
        if(closed||entries.get(id)!==entry)throw Error('request_cancelled');
        Object.assign(entry,result);
        bytes+=entry.blob.size;
        // Keep the last page's working set without growing with the entire archive.
        for(const [other,item] of entries){
          if(bytes<=64*1024*1024)break;
          if(other!==id&&item.blob)discard(other);
        }
        return entry;
      }).catch(error=>{
        if(entries.get(id)===entry)discard(id);
        throw error;
      });
      return entry.pending;
    }
    async function remember(value,blob){
      const id=marker(value);
      if(!id||!pins.has(id)||!blob)return;
      try{
        const hash=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
        const digest=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
        await persist(id,blob,digest);
      }catch{/* The independent copy is already saved in the archive. */}
    }
    const pattern=/^\/api\/v1\/business\/media\?id=([a-f0-9]{64})$/;
    // Retain the original URL for previews, downloads and native fallback. Let native
    // lazy loading choose when to resolve a picture, including long chat histories.
    const waiting='data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=';
    function pictures(html){
      return html.replace(/<img\b[^>]*? src="\/api\/v1\/business\/media\?id=([a-f0-9]{64})"/g,(tag,id)=>{
        if(tag.includes(' srcset='))return tag;
        const entry=entries.get(id);
        const src=entry?.version===sequence()&&entry.url||waiting;
        return tag.replace(' src="',' srcset="'+src+'" src="');
      });
    }
    document.addEventListener('load',async event=>{
      const image=event.target;
      if(image.tagName!=='IMG'||image.srcset!==waiting)return;
      const id=pattern.exec(image.getAttribute('src'))?.[1];
      if(!id)return;
      try{
        const entry=await get(id);
        if(image.isConnected&&image.srcset===waiting)image.srcset=entry.url??=URL.createObjectURL(entry.blob);
      }catch{
        if(image.isConnected&&image.srcset===waiting){
          image.removeAttribute('src');
          image.removeAttribute('srcset');
        }
      }
    },{capture:true,signal});
    function discardKind(kind){
      for(const [id,entry] of entries)if(entry.blob?.type.startsWith(kind+'/'))discard(id);
    }
    return {sync,pictures,close,remember,discardKind,discard:value=>discard(marker(value)),blob:async value=>(await get(marker(value))).blob};
  }

  async function readPage(generation){
    const client=globalThis.SnowPhoneModelClient;
    const controller=new AbortController();
    globalThis.addEventListener('pagehide',event=>{
      if(!event.persisted)controller.abort();
    },{signal:controller.signal});
    const head=()=>client.pageTransaction(undefined,controller.signal);
    const timer=setTimeout(()=>controller.abort(),25000);
    const {signal}=controller;
    try{
      await client.startBusinessPage(generation,signal);
      await navigator.locks.request('snow-phone-page-'+generation,{signal},()=>client.reconcile(generation,signal));
      return {client,controller,head,timer,stamp:await head()};
    }catch(error){clearTimeout(timer);controller.abort();throw error;}
  }

  // Overlap authenticated reads with module compilation. A legacy tag waits for open.
  const tagged=globalThis.document?.currentScript?.dataset?.generation;
  let pending=tagged&&(!globalThis.snowStartup||globalThis.snowStartup.verified&&!globalThis.snowStartup.blocked)?readPage(tagged):undefined;
  pending?.catch(()=>{}); // open awaits the original rejection even if compilation finishes later.
  globalThis.openSnowPhonePage=async generation=>{
    if(pending&&generation!==tagged)conflict();
    const reading=pending??readPage(generation);
    pending=undefined;
    const snapshot=await reading;
    const {client,controller,head,timer}=snapshot;
    let {stamp}=snapshot,view;
    try{
      for(let i=0;;i++){
        if(stamp.generation!==generation)conflict();
        view=await load(client,controller.signal,accountPage()&&new URLSearchParams(location.search).get('maintenance')!=='1'?new Map():undefined);
        const next=await head();
        controller.signal.throwIfAborted();
        if(same(stamp,next))break;
        if(!accountPage()||!globalThis.snowStartup?.verified||i>=2||
           next.generation!==generation||next.sequence<=stamp.sequence)conflict();
        stamp=next;
      }
    }catch(error){controller.abort();throw error;}
    finally{clearTimeout(timer);}
    let current={generation,raw:JSON.stringify(view.data)};
    let stale=false,unconfirmed;
    // Notify sibling tabs without sharing profile or message data. Changes
    // are accepted only from a verified SQLite snapshot.
    const channel=accountPage()&&typeof BroadcastChannel==='function'?
      new BroadcastChannel('snow-phone-withdrawals-'+generation):undefined;
    controller.signal.addEventListener('abort',()=>channel?.close(),{once:true});
    const requireVersion=expected=>{if(stale||expected!==current||controller.signal.aborted)conflict();};
    let acceptContacts,unrelatedHead;
    // A suspended page may have missed a server-side append. Keep all other
    // conflicts on the existing restoration path, including edits and withdrawals.
    async function contactChanges(next,signal){
      const mode={source:'sqlite'},chat=client.conversationStore(mode);
      const {update}=await chat.pageUpdates(stamp.sequence,signal);
      if(!update||!same(next,update.head))return load(client,signal,view.ranges,!view.appRows.inspectionSummary);
      const data={...view.data},updated={...view,data};
      if(update.shared){
        const collections=update.shared.collections;
        updated.collections=collections;
        data.desktopNotes=collections['desktop-note'].map(row=>({...row.payload,id:row.id}));
        data.desktopNotePlan=collections['desktop-note-plan'][0]?.payload;
      }
      if(update.social){
        updated.socialRows={...update.social,reels:view.socialRows.reels};
        data.couples=client.socialStore(mode).project(update.social).couples;
      }
      if(update.items.length){
        updated.messages=[...view.messages,...update.items];
        data.messages=[...view.data.messages,...update.items.map(row=>({...row.profile,id:row.id,role:row.role}))];
      }
      return updated;
    }
    async function refreshContacts(observed,signal){
      const next=observed??await head();
      if(same(stamp,next))return true;
      if(!acceptContacts||next.generation!==generation||stale||unconfirmed||signal?.aborted||
        next.sequence<=stamp.sequence||same(unrelatedHead,next))return false;
      return navigator.locks.request('snow-phone-page-'+generation,{signal},async()=>{
        if(same(stamp,next))return true;
        if(signal?.aborted||next.sequence<=stamp.sequence||same(unrelatedHead,next))return false;
        const expected=current,updated=await contactChanges(next,signal??controller.signal);
        if(!same(next,await client.pageTransaction(undefined,signal??controller.signal))||expected!==current||stale||unconfirmed||controller.signal.aborted||signal?.aborted)return false;
        const prior=keyed(view.data.messages),incoming=updated.data.messages.filter(m=>!prior.has(m.id));
        const retained=updated.data.messages.filter(m=>prior.has(m.id));
        const before=view.data.desktopNotes||[],notes=updated.data.desktopNotes||[];
        const ids=keyed(before),added=notes.filter(note=>!ids.has(note.id));
        const plan=updated.data.desktopNotePlan,changedPlan=!same(view.data.desktopNotePlan,plan);
        const board=added.length||changedPlan?{desktopNotes:notes,desktopNotePlan:plan}:undefined;
        const role=view.data.togetherRoleId,priorSpace=role&&view.data.couples?.[role];
        const invitation=updated.data.couples?.[role]?.invitation;
        // A released reservation stores just {day}. Keep all other same-day edits protected.
        const priorInvite=priorSpace?.invitation;
        const fresh=priorSpace?.acceptedAt&&invitation?.generationAttempted===true&&
          /^\d{4}-\d{2}-\d{2}$/.test(invitation.day)&&
          (!priorInvite||priorInvite.day<invitation.day||same(priorInvite,{day:invitation.day}));
        const invite=fresh&&(
          Object.keys(invitation).length===4&&['answer','photo'].includes(invitation.kind)&&
            typeof invitation.question==='string'&&invitation.question.trim()&&invitation.question.length<=500||
          Object.keys(invitation).length===3&&invitation.generationError==='invitation_unavailable'
        )?{role,invitation}:undefined;
        const garden=gardenArrival(view.data,updated.data);
        const projected=invite||garden?{couples:{...view.data.couples}}:{};
        if(invite)projected.couples[role]={...priorSpace,invitation};
        if(garden)projected.couples[garden.role]={...projected.couples[garden.role],garden:garden.garden};
        // Only accept newly prepended notes and the server's dispatch marker. Retain local
        // drafts and reject edits or deletions beyond the board's normal 30-entry rollover.
        if(!incoming.length&&!board&&!invite&&!garden||changedPlan&&(!plan?.attempt?.startsWith('desktop-note-')||plan.text)||
          added.some(note=>!note.id||!note.roleId||typeof note.text!=='string'||!note.text.trim()||!Number.isSafeInteger(note.createdAt))||
          !same(notes,added.length?[...added,...before].slice(0,30):before)||
          incoming.some(m=>m.author!=='char'||m.kind!=='proactive'||m.revoked||
          !m.id||!m.role||typeof m.text!=='string'||!m.text.trim()||!Number.isSafeInteger(m.createdAt))||
          retained.length!==prior.size||retained.some(m=>!same(m,prior.get(m.id)))||
          !same({...view.data,...board,...projected,messages:[]},{...updated.data,messages:[]})){
          unrelatedHead=next;
          return false;
        }
        const saved=JSON.parse(current.raw);
        saved.messages.push(...incoming);
        if(board)Object.assign(saved,board);
        if(invite){
          if(saved.togetherRoleId!==role||!saved.couples?.[role]?.acceptedAt||
            !same(saved.couples[role].invitation,priorSpace.invitation))return false;
          saved.couples[role].invitation=invitation;
        }
        if(garden){
          if(saved.coupleDesktopRoleId!==garden.role||!same(saved.couples?.[garden.role]?.garden,view.data.couples[garden.role].garden))return false;
          saved.couples[garden.role].garden=garden.garden;
        }
        const version={generation,raw:JSON.stringify(saved)};
        if(!acceptContacts(expected,version,structuredClone(incoming),structuredClone(board),structuredClone(invite),structuredClone(garden)))return false;
        current=version;view=updated;stamp=next;
        return true;
      });
    }
    client.confirmRestoredPage=async signal=>{
      if(stale||unconfirmed||controller.signal.aborted)return false;
      signal=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
      await client.startBusinessPage(generation,signal);
      return refreshContacts(await client.pageTransaction(undefined,signal),signal);
    };
    const library=view.library;
    const media=pageMedia(generation,library,controller.signal,()=>stamp.sequence);
    media.sync(view.data);
    // A media reference identifies a slot, not its bytes. Bind the editor's representation
    // only to rows loaded at open or changed by this page's own confirmed transaction.
    // A remote head refresh alone must never bless a newer image at the same slot.
    const confirmedMedia=new Map(),rowIndexes=new WeakMap();
    const index=rows=>{
      if(!rowIndexes.has(rows))rowIndexes.set(rows,keyed(rows));
      return rowIndexes.get(rows);
    };
    function mediaOwner({id,owner}){
      if(owner==='user')return view.profiles.user;
      if(owner==='settings')return index(view.appRows.apps).get('settings');
      return index(owner==='role'?view.profiles.roles:view.messages).get(id);
    }
    function bindMediaSources(previous,local){
      function bind(row,prior,editor,owner){
        if(!row||prior?.revision===row.revision)return;
        const visit=(value,localValue)=>{
          if(typeof value==='string'&&/^(?:snow-phone|nellie)-media:[a-f0-9]{64}$/.test(value)){
            const known=confirmedMedia.get(value);
            if(known&&known.revision!==prior?.revision&&known.local===localValue)return;
            confirmedMedia.set(value,{owner,id:row.id,revision:row.revision,local:localValue});
          }else if(value&&typeof value==='object'){
            for(const [key,child] of Object.entries(value))visit(child,localValue?.[key]);
          }
        };
        visit(row.profile??row.value,editor);
      }
      if(previous?.appRows!==view.appRows)
        bind(index(view.appRows.apps).get('settings'),previous&&index(previous.appRows.apps).get('settings'),local.settings,'settings');
      // Partial refreshes keep the profile table and never publish new message media.
      if(previous?.profiles!==view.profiles){
        bind(view.profiles.user,previous?.profiles.user,local.user,'user');
        const roles=keyed(local.roles),messages=keyed(local.messages);
        for(const row of view.profiles.roles)bind(row,previous&&index(previous.profiles.roles).get(row.id),roles.get(row.id),'role');
        for(const row of view.messages)bind(row,previous&&index(previous.messages).get(row.id),messages.get(row.id),'message');
      }
      // Drop deleted or replaced slots, including any old inline image held by this tab.
      for(const [marker,saved] of confirmedMedia)if(mediaOwner(saved)?.revision!==saved.revision)confirmedMedia.delete(marker);
    }
    if(accountPage())bindMediaSources(undefined,view.data);
    if(accountPage())client.releaseRoleMedia=role=>media.sync(view.data,{clearRole:role});
    if(accountPage())client.discardMediaCache=media.discardKind;
    const shelf=new Map();
    // Only after a verified page receipt. Refresh actual committed rows, never the draft.
    async function readChanges(changes){
      const ids=[],fields=new Set();
      let socialChanged=false;
      for(const {type,body} of changes){
        const {role,command}=body;
        if(type==='interaction'&&['couple','keepsake'].includes(body.domain)&&
          !/data:image\/|"(?:photo|audio)":/.test(JSON.stringify(body.value))){
          socialChanged=true;
          continue;
        }
        // Media publication can also update revisions on other owners.
        if(/data:image\/|"(?:recording|generatedVoice|charMedia|musicArtwork)":/.test(JSON.stringify(command)))return;
        if(type==='messages'&&(command.action==='append'||command.action==='agent-reply'&&
          !command.withdraw.length&&!command.replaces&&command.messages.length)){
          // A legacy source can acquire a turn id as a side effect.
          if(command.source&&!view.messages.some(m=>m.id===command.source.id&&m.role===role&&m.profile.turnId))return;
          for(const {id} of command.messages)ids.push({role,id});
        }else if(type==='note-order'||type==='app'&&command.action==='edit'&&command.kind==='note'){
          fields.add('notes');
        }else if(type==='app'&&command.action==='checkout'&&command.value.payment==='character'){
          fields.add(command.domain==='shopping'?'shopping':'deliveryOrders');
          ids.push(...command.messages);
        }else if(type==='app'&&command.action==='edit'&&command.kind==='app'&&
          ['shopping','generatedDeliveryShops'].includes(command.id)&&!command.remove){
          fields.add(command.id);
        }else return;
      }
      if(ids.length>4)return;
      const mode={source:'sqlite'},signal=controller.signal;
      const chat=client.conversationStore(mode),apps=client.remainingAppsStore(mode);
      const social=client.socialStore(mode);
      const [rows,appRows,socialRows]=await Promise.all([
        Promise.all(ids.map(({role,id})=>chat.message(role,id,signal))),
        fields.size?apps.read(signal,!!view.appRows.inspectionSummary):view.appRows,
        socialChanged?social.read(undefined,signal,!!view.appRows.inspectionSummary):view.socialRows
      ]);
      if(rows.some((row,i)=>row.role!==ids[i].role||row.id!==ids[i].id||row.historyOnly||
        row.revision!==1||row.profile?.id!==row.id||row.profile.role!==row.role))return;
      const data={...view.data};
      if(socialChanged)data.couples=social.project(socialRows).couples;
      if(fields.size){
        const saved=apps.project(appRows);
        normalizeShopping(saved);
        for(const key of fields)data[key]=saved[key];
      }
      if(rows.length)data.messages=[...data.messages,...rows.map(row=>({...row.profile}))];
      return {...view,data,appRows,socialRows,messages:rows.length?[...view.messages,...rows]:view.messages};
    }
    async function refresh(changes){
      const next=await head();
      if(next.sequence!==stamp.sequence+1||next.generation!==generation)conflict();
      if(accountPage()&&changes?.length===1&&changes[0].type==='archive'){
        // The library receipt advances the sequence without changing any page field.
        stamp=next;
        return;
      }
      const partial=accountPage()&&changes?await readChanges(changes):undefined;
      const updated=partial??await load(client,controller.signal,view.ranges,!view.appRows.inspectionSummary);
      if(!same(next,await head()))conflict();
      view=updated;
      stamp=next;
      void media.sync(view.data,{committed:true});
    }
    // Called under the page save lock. A second page can advance the sequence
    // while the plant and its owner stay identical. Never merge two gardens.
    async function refreshGardenHead(role,signal){
      requireVersion(current);
      if(!accountPage()||unconfirmed)conflict();
      signal.throwIfAborted();
      const latest=()=>client.pageTransaction(undefined,signal);
      const next=await latest();
      if(next.generation!==generation||next.sequence<stamp.sequence)conflict();
      if(!same(next,stamp)){
        const updated=await load(client,signal,view.ranges,!view.appRows.inspectionSummary);
        if(!same(next,await latest()))conflict();
        signal.throwIfAborted();
        if(!same(JSON.parse(current.raw).couples?.[role]?.garden,updated.data.couples?.[role]?.garden))
          throw Error('garden_target_changed');
        view=updated;stamp=next;media.sync(view.data);
      }
      return {...stamp};
    }
    async function books(mode,action){
      const signal=controller.signal;
      signal.throwIfAborted();
      if(mode==='readonly'){
        const records=[];
        let after=-1;
        for(;;){
          const rows=await library.shelf(after,30,signal);
          for(const row of rows){
            shelf.set(row.id,row);
            records.push({...row.book,...row.progress,id:row.id});
            after=row.ordinal;
          }
          if(rows.length<30)return records;
        }
      }
      if(!same(stamp,await head()))conflict();
      let pending,request,readKey;
      const store={
        put(value){pending={value};},
        delete(id){pending={id};},
        get(key){readKey=key;request={};return request;}
      };
      action(store,{abort:conflict});
      if(request){
        const row=await library.book(readKey.slice(9),signal);
        request.result={readingState:{...row.progress,discussion:row.discussion}};
        request.onsuccess();
      }
      if(!pending)return;
      const operationId=uuid();
      const value=pending.value;
      if(!value){
        const id=pending.id;
        await library.deleteBook({id,operationId,expectedRevision:shelf.get(id).revision},signal);
        shelf.delete(id);
      }else if(value.readingState){
        const id=value.id.slice(9),row=shelf.get(id);
        const {discussion,...position}=value.readingState;
        const saved=await library.saveReading({id,operationId,expectedRevision:row.revision,version:row.version,position,discussion},signal);
        if(discussion&&(saved.result?.id!==id||saved.result.revision!==row.revision+1||
           saved.result.version!==row.version||saved.result.progress?.charId!==(position.charId??row.progress?.charId)||
           saved.result.progress?.anchor!==(position.anchor??row.progress?.anchor)||!same(saved.result.discussion,discussion)))conflict();
        shelf.set(id,saved.result);
      }else if(value.recordType==='model-output'){
        const changes=[{type:'archive',body:{operationId,value}}];
        await client.pageTransaction({generation,sequence:stamp.sequence,changes},signal);
        return refresh(changes);
      }else{
        const {id,text,...book}=value;
        if(shelf.has(id)){
          const owner={kind:'book',id,sub:''};
          const refs=await library.references(owner,signal);
          const ref=refs.find(row=>same(row.field,['cover']));
          const bytes=Uint8Array.from(atob(book.cover.split(',')[1]),char=>char.charCodeAt(0));
          const file=await library.uploadMedia(bytes,book.cover.split(';')[0].slice(5),signal);
          await refresh();
          await library.saveReference({owner,operationId,field:['cover'],objectId:file.id,expectedRevision:ref?.revision??0},signal);
        }else await client.pageTransaction({generation,sequence:stamp.sequence,changes:[{type:'book',body:{id,operationId,book,text}}]},signal);
        shelf.set(id,await library.book(id,signal));
      }
      await refresh();
    }
    return {
      books,media,
      matchesSourceMedia(local,marker){
        const saved=confirmedMedia.get(marker);
        if(!saved||saved.local!==local)return false;
        return mediaOwner(saved)?.revision===saved.revision;
      },
      async rememberMedia(message,photo,voice,favorite=false){
        const saved=view.data.couples?.[message.role]?.keepsakes?.[message.id];
        const row=view.data.messages.find(m=>m.id===message.id&&m.role===message.role);
        if(photo)await media.remember(saved?.photo,photo);
        if(voice)await media.remember(favorite?saved?.audio?.base64:
          row?.recording?.base64||row?.generatedVoice?.base64||row?.savedVoice?.audio?.base64,voice);
      },
      savedVoiceUrl(message){
        // Use the authenticated media URL for the saved clip. Some WebKit ports cannot play Blob URLs.
        if(stale||unconfirmed||controller.signal.aborted||!message?.id||!message.role||message.revoked)return;
        const row=view.data.messages.find(m=>m.id===message.id&&m.role===message.role);
        if(!row||row.author!==message.author||row.revoked||row.kind!==message.kind)return;
        const recording=message.kind==='voiceMessage'&&message.author==='user';
        if(!recording&&(message.author!=='char'||message.charMedia?.kind!=='voice'||row.charMedia?.kind!=='voice'||
          message.charMedia.status!=='done'||row.charMedia.status!=='done'||!message.charMedia.id||row.charMedia.id!==message.charMedia.id))return;
        const key=recording?'recording':'generatedVoice';
        const clip=row[key],currentClip=message[key];
        if(!clip||!currentClip||clip.mime!==currentClip.mime||typeof currentClip.base64!=='string'||
          !['audio/webm','audio/mp4','audio/ogg','audio/wav','audio/mpeg'].includes(clip.mime))return;
        const marker=/^(?:snow-phone|nellie)-media:([a-f0-9]{64})$/.exec(clip.base64);
        if(!marker||currentClip.base64.includes(':')&&currentClip.base64!==clip.base64)return;
        return library.mediaUrl(marker[1]);
      },
      async audio(marker){
        if(!/^(?:snow-phone|nellie)-media:[a-f0-9]{64}$/.test(marker))throw Error('business_media_invalid');
        return media.blob(marker);
      },
      gardenHead(){
        requireVersion(current);
        if(unconfirmed)conflict();
        return {...stamp};
      },
      gardenCareHead(role,signal){
        return this.withSaveLock(()=>refreshGardenHead(role,signal));
      },
      async requireCurrent(){
        requireVersion(current);
        if(!same(stamp,await head()))conflict();
      },
      withConfirmedPage(check){
        return this.withSaveLock(async()=>{
          await this.requireCurrent();
          if(stale||unconfirmed)conflict();
          // current.raw can retain a tab's draft after a three-way merge.
          return check(view.data);
        });
      },
      async walletSnapshot(){
        const next=await head();
        if(next.generation!==generation)conflict();
        if(same(next,stamp))return;
        const {wallet}=await client.remainingAppsStore({source:'sqlite'}).read(controller.signal);
        if(!same(next,await head()))conflict();
        if(wallet&&wallet.balance!==wallet.ledger.reduce((total,row)=>total+row.cents,0))conflict();
        return wallet;
      },
      confirmedBackground(){
        requireVersion(current);
        return view.data.settings?.background;
      },
      confirmedNote(id){
        requireVersion(current);
        return structuredClone(view.data.notes?.find(note=>note.id===id));
      },
      async currentReading(role){
        // The existing shelf endpoint returns metadata only. Never fetch a book body in chat.
        await this.requireCurrent();
        let after=-1,latest,ambiguous=false;
        for(;;){
          const rows=await library.shelf(after,30,controller.signal);
          for(const row of rows){
            after=row.ordinal;
            const progress=row.progress;
            if(progress?.charId!==role||!Number.isFinite(progress.openedAt)||progress.openedAt<=0)continue;
            if(!latest||progress.openedAt>latest.progress.openedAt){latest=row;ambiguous=false;}
            else if(progress.openedAt===latest.progress.openedAt)ambiguous=true;
          }
          if(rows.length<30)break;
        }
        await this.requireCurrent();
        if(!latest||ambiguous)return;
        const {id,book,progress,revision,version}=latest;
        const {anchor,openedAt}=progress;
        if(!Number.isSafeInteger(anchor)||anchor<0||typeof book.title!=='string'||!book.title.trim())return;
        shelf.set(id,latest);
        return {id,title:book.title,chapters:book.chapters,charId:role,anchor,openedAt,revision,version};
      },
      async confirmBubble(target,operation,answer){
        const row=await library.book(target.id,controller.signal);
        const matches=row.discussion.filter(item=>item.operation===operation);
        if(row.version!==target.version||row.revision!==target.revision+1||row.progress.charId!==target.charId||
           row.progress.anchor!==target.anchor||matches.length!==1||matches[0].charId!==target.charId||
           matches[0].anchor!==target.anchor||matches[0].answer!==answer)conflict();
      },
      async readBook(id){
        const row=await library.book(id,controller.signal);
        const text=await library.body(id,row.version,controller.signal);
        shelf.set(id,row);
        return {...row.progress,discussion:row.discussion,text};
      },
      prepare(state){
        for(const rows of [state.messages,state.events,state.desktopNotes,state.posts,state.callHistory,
          ...state.roles.map(role=>role.chatDaily?.diaries),...state.posts.map(post=>post.comments)]){
          for(const row of rows||[])if(row&&typeof row==='object'&&!row.id)row.id=uuid();
        }
      },
      chatActions:true,
      onWithdrawal(listener){if(channel)channel.onmessage=listener;},
      needsInspection:()=>!!view.appRows.inspectionSummary,
      inspectionSummary:role=>view.appRows.inspectionSummary?.[role],
      async openInspection(expected,accept){
        requireVersion(expected);
        if(unconfirmed||!view.appRows.inspectionSummary)conflict();
        const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]);
        const {apps,reels}=await client.remainingAppsStore({source:'sqlite'}).inspection(signal);
        if(!same(stamp,await client.pageTransaction(undefined,signal)))conflict();
        requireVersion(expected);
        if(unconfirmed||!view.appRows.inspectionSummary)conflict();
        const fields=Object.fromEntries(apps.map(row=>[row.id,row.value]));
        fields.reelSaves=Object.fromEntries(reels.map(row=>[row.id,row.payload.saved]));
        const raw=JSON.parse(current.raw);
        const version={generation,raw:JSON.stringify({...raw,...fields})};
        if(!accept(version,structuredClone(fields),inspectionFields))conflict();
        current=version;
        Object.assign(view.data,fields);
        view.appRows={...view.appRows,apps:[...view.appRows.apps,...apps]};
        delete view.appRows.inspectionSummary;
        view.socialRows={...view.socialRows,reels};
        media.sync(view.data);
      },
      needsConversation(role){
        const range=view.ranges?.get(role);
        return range&&!range.opened&&(range.after||range.hasCalls||range.diaries);
      },
      async openConversation(role,expected,accept){
        requireVersion(expected);
        const range=view.ranges?.get(role);
        if(!range||range.opened||unconfirmed)conflict();
        const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]);
        const mode={source:'sqlite'},chat=client.conversationStore(mode);
        const [page,details,calls]=await Promise.all([
          range.after?chat.recentMessages(role,{limit:100,signal}):undefined,
          range.diaries?client.characterLifeStore(mode).read(role,{signal}):undefined,
          range.hasCalls?chat.calls(role,{limit:100,signal}):undefined
        ]);
        let after=calls?.next;
        while(after){
          const part=await chat.calls(role,{limit:100,after,signal});
          calls.items.push(...part.items);after=part.next;
        }
        if(!same(stamp,await client.pageTransaction(undefined,signal)))conflict();
        requireVersion(expected);
        if(unconfirmed||range!==view.ranges?.get(role))conflict();
        const existing=keyed(view.messages);
        const rows=(page?.items??[]).filter(row=>!existing.has(row.id));
        if(rows.some(row=>row.role!==role||row.historyOnly))conflict();
        const additions=rows.map(row=>({...row.profile,id:row.id,role}));
        const history=(calls?.items??[]).map(row=>({...row.profile,id:row.id,role,turns:row.turns.map(t=>({...t.profile,id:t.id}))}));
        const diaries=details?.collections.diary.map(row=>({...row.payload,id:row.id}));
        const raw=JSON.parse(current.raw);
        const apply=data=>{
          data.messages.unshift(...additions);
          data.callHistory.push(...history);
          if(diaries)data.roles.find(r=>r.id===role).chatDaily.diaries=diaries;
        };
        apply(raw);
        const version={generation,raw:JSON.stringify(raw)};
        if(!accept(version,structuredClone({additions,history,diaries})))conflict();
        current=version;
        apply(view.data);
        if(details)view.daily.set(role,details.collections);
        view.messages=[...rows,...view.messages];
        view.ranges.set(role,{opened:true,after:page?.next,remembered:page?.remembered,ids:[...rows.map(row=>row.id),...range.ids]});
        media.sync(view.data);
        bindMediaSources(undefined,view.data);
      },
      earlierMemories(role){
        return (view.ranges?.get(role)?.remembered??[]).map(row=>({...row,remembered:true}));
      },
      async invitationMessages(role){
        const version=current,signal=AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]);
        const chat=client.conversationStore({source:'sqlite'}),rows=[];
        let after;
        do{
          const part=await chat.invitationMessages(role,after,signal);
          rows.push(...part.items);
          after=part.next;
        }while(after);
        if(!same(stamp,await client.pageTransaction(undefined,signal)))conflict();
        requireVersion(version);
        return rows;
      },
      hasEarlierMessages:role=>!!view.ranges?.get(role)?.after,
      async earlierMessages(role,expected,accept){
        requireVersion(expected);
        const range=view.ranges?.get(role);
        if(!range?.after||unconfirmed)return;
        const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]);
        const page=await client.conversationStore({source:'sqlite'}).recentMessages(role,{limit:100,after:range.after,signal});
        if(!same(stamp,await client.pageTransaction(undefined,signal)))conflict();
        requireVersion(expected);
        if(unconfirmed||range!==view.ranges?.get(role)||page.items.some(row=>row.role!==role||row.historyOnly))conflict();
        const existing=keyed(view.messages);
        const rows=page.items.filter(row=>!existing.has(row.id));
        const additions=rows.map(row=>({...row.profile,id:row.id,role}));
        const raw=JSON.parse(current.raw);
        raw.messages.unshift(...additions);
        const version={generation,raw:JSON.stringify(raw)};
        if(!accept(version,structuredClone(additions)))conflict();
        current=version;
        view.data.messages.unshift(...additions);
        view.messages=[...rows,...view.messages];
        view.ranges.set(role,{opened:true,after:page.next,remembered:page.remembered,ids:[...rows.map(row=>row.id),...range.ids]});
        media.sync(view.data);
        bindMediaSources(undefined,view.data);
      },
      onBackgroundContact(listener){acceptContacts=listener;return refreshContacts;},
      async chatWithdrawals(expected,checkRemote,identityVersion){
        if(!accountPage()||unconfirmed||stale||controller.signal.aborted)return;
        requireVersion(expected);
        let data=view.data,updated,next;
        if(checkRemote){
          next=await head();
          if(next.generation!==generation)conflict();
          if(!same(next,stamp)){
            updated=await load(client,controller.signal,view.ranges,!view.appRows.inspectionSummary);
            data=updated.data;
            if(!same(next,await head()))conflict();
          }
          requireVersion(expected);
        }
        const latest=keyed(data.messages);
        const identityChanged=data.user?.identityVersion&&data.user.identityVersion!==identityVersion;
        const saved=JSON.parse(current.raw),withdrawals=[],previews=[];
        // A surviving id with a different attempt proves which old turn was replaced.
        // Never treat an absent row alone as a deletion in a partial snapshot.
        const replacements=new Map();
        if(updated){
          const missing=new Map();
          for(const old of saved.messages){
            if(old.author!=='char'||old.revoked||latest.has(old.id)||!updated.ranges?.has(old.role))continue;
            if(!missing.has(old.role))missing.set(old.role,[]);
            missing.get(old.role).push(old.id);
          }
          if(missing.size){
            const chat=client.conversationStore({source:'sqlite'});
            const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]);
            for(const [role,ids] of missing)for(let i=0;i<ids.length;i+=100){
              const batch=ids.slice(i,i+100);
              const result=await chat.replacedMessages(role,batch,signal);
              for(const id of result.ids)if(batch.includes(id))replacements.set(id,[]);
            }
            if(!same(next,await client.pageTransaction(undefined,signal)))conflict();
            requireVersion(expected);
          }
        }
        for(const old of saved.messages){
          const row=latest.get(old.id);
          if(old.author!=='char'||!row?.attemptId||row.attemptId===old.attemptId||
            row.role!==old.role||row.author!=='char'||replacements.has(old.id))continue;
          const members=saved.messages.filter(m=>m.role===old.role&&m.author==='char'&&
            (m.id===old.id||old.deliveryId&&m.deliveryId===old.deliveryId||old.attemptId&&m.attemptId===old.attemptId));
          const group=data.messages.filter(m=>m.role===old.role&&m.author==='char'&&m.attemptId===row.attemptId);
          members.forEach((member,index)=>replacements.set(member.id,index?[]:structuredClone(group)));
        }
        if(replacements.size)saved.messages=saved.messages.flatMap(m=>replacements.get(m.id)??[m]);
        const known=keyed(saved.messages);
        const arrivals=checkRemote?[]:data.messages.filter(row=>row.kind==='proactive'&&row.author==='char'&&!known.has(row.id)&&!row.revoked);
        if(identityChanged){
          saved.user=data.user;
          if(updated){view=updated;stamp=next;media.sync(data);}
        }
        for(const [i,old] of saved.messages.entries()){
          const row=latest.get(old.id);
          if(old.revoked)continue;
          if(old.quotes){
            const values=row&&row.role===old.role&&same(row.quotes,old.quotes)?row.quotePreviews:undefined;
            if(!same(old.quotePreviews,values)){
              old.quotePreviews=values;
              previews.push({id:old.id,role:old.role,values:structuredClone(values)});
            }
          }
          if(!row||old.role!==row.role||old.author!==row.author)continue;
          if(!row.revoked&&(row.author!=='user'||!Array.isArray(row.bubbleIds)))continue;
          const {id,role,author,turnId,attemptId,createdAt}=row;
          if(!row.revoked&&!old.bubbleParts?.some((_,i)=>!row.bubbleIds.includes(old.bubbleIds?.[i]??'part-'+i)))continue;
          const notice=row.revoked?{id,role,author,turnId,attemptId,createdAt,text:'',revoked:true,...typeof row.imageSourceId==='string'&&{imageSourceId:row.imageSourceId}}:structuredClone(row);
          saved.messages[i]=notice;
          withdrawals.push(notice);
        }
        if(!withdrawals.length&&!identityChanged&&!previews.length&&!arrivals.length&&!replacements.size)return;
        saved.messages.push(...arrivals);
        // Advance the cursor version only if the confirmed changes completely explain
        // the new snapshot. Unrelated concurrent edits still require the normal merge.
        if(updated&&same({...view.data,messages:[]},{...data,messages:[]})&&saved.messages.length===latest.size&&
          saved.messages.every(m=>{
            const match=latest.get(m.id);
            return m.revoked?match?.revoked&&match.role===m.role&&match.author===m.author:same(m,match);
          })){
          view=updated;stamp=next;media.sync(data);
        }
        current={generation,raw:JSON.stringify(saved)};
        return {version:current,withdrawals,previews,replacements,arrivals:structuredClone(arrivals),identity:identityChanged?structuredClone(saved.user):undefined};
      },
      isHistoryOnly:(role,id)=>view.historyOnly.has(JSON.stringify([role,id])),
      archiveCount:role=>view.archivedCounts.get(role)||0,
      async archivedMessages(role,after,signal){
        const expected=current,total=view.archivedCounts.get(role);
        requireVersion(expected);
        if(!accountPage()||!total||unconfirmed)conflict();
        const result=await client.conversationStore({source:'sqlite'}).archivedMessages(role,{limit:100,after,signal});
        requireVersion(expected);
        if(unconfirmed||result.total!==total||!Array.isArray(result.items)||!result.items.length||result.items.length>100||
          result.items.some(row=>!row.id||row.historyOnly!==true||row.role!==role||!row.profile||
            (row.profile.role!==undefined&&row.profile.role!==role)))conflict();
        return result;
      },
      async dailyRefresh(expected,state,canApply){
        requireVersion(expected);
        const next=await head();
        if(same(next,stamp))return expected;
        if(unconfirmed||next.generation!==generation)conflict();
        const updated=await load(client,controller.signal,view.ranges,!view.appRows.inspectionSummary);
        if(!same(next,await head())||!canApply())conflict();
        requireVersion(expected);
        // Only adopt authoritative daily fields. Leave unrelated concurrent changes to normal conflict handling.
        const managed=client.dailyManaged;
        const fields=managed.map(k=>k==='diary'?'diaries':'schedule');
        const projection=data=>({...data,roles:data.roles.map(role=>{
          const daily={...role.chatDaily};
          for(const field of fields)delete daily[field];
          return {...role,chatDaily:daily};
        })});
        if(!same(projection(view.data),projection(updated.data)))conflict();
        const raw=JSON.parse(current.raw);
        const changes=[];
        for(const role of updated.data.roles){
          const previous=view.data.roles.find(r=>r.id===role.id);
          const actual=state.roles.find(r=>r.id===role.id);
          const saved=raw.roles.find(r=>r.id===role.id);
          if(!actual||!saved||!previous)conflict();
          for(const field of fields){
            const value=role.chatDaily?.[field];
            if(same(previous.chatDaily?.[field],value))continue;
            if(!same(actual.chatDaily?.[field],saved.chatDaily?.[field]))conflict();
            changes.push({actual,saved,field,value});
          }
        }
        for(const {actual,saved,field,value} of changes){
          (saved.chatDaily??={})[field]=value;
          (actual.chatDaily??={})[field]=structuredClone(value);
        }
        current={generation,raw:JSON.stringify(raw)};
        view=updated;
        stamp=next;
        return current;
      },
      readVersion:()=>current,readState:()=>JSON.parse(current.raw),requireVersion,
      // A note may be saved while the image is generated. Bind the result to
      // the original role and message, and recheck the refreshed view under lock.
      avatarGuard(role,source){
        if(!accountPage())return;
        const revision=()=>view.profiles.roles.find(row=>row.id===role)?.revision;
        const profile=revision(),id=source.id,turn=source.turnId,text=source.text;
        const identity=view.data.user?.identityVersion;
        return ()=>{
          requireVersion(current);
          const row=view.data.messages.find(m=>m.id===id&&m.role===role);
          if(unconfirmed||!profile||profile!==revision()||view.data.user?.identityVersion!==identity||
             !id||!turn||source.id!==id||source.text!==text||row?.author!=='user'||row.revoked||row.turnId!==turn||row.text!==text||
             view.data.settings.behavior4!==true||view.data.settings.behavior6!==true)conflict();
        };
      },
      confirmedCouple(id){
        requireVersion(current);
        return structuredClone(view.data.couples?.[id]);
      },
      withSaveLock:action=>navigator.locks.request('snow-phone-page-'+generation,action),
      async commitMusicShare(message,expected,checkOnly){
        // Isolate the append from any unrelated edits made while its receipt is missing.
        const saved=JSON.parse(current.raw);
        saved.messages.push(message);
        return this.commitRaw(JSON.stringify(saved),expected,{share:message,checkOnly});
      },
      canReplyToShare(message){
        if(stale||controller.signal.aborted)return false;
        const latest=view.data.messages.findLast(m=>m.role===message.role);
        return latest?.id===message.id&&latest.author==='user'&&!latest.revoked&&
          latest.turnId===message.turnId&&latest.text===message.text;
      },
      async commitRaw(raw,expected,{share,checkOnly=false,delivery,toolOperation,recovery,onRecoveredAppend,gardenVisit,avatarCheck,checkSource}={}){
        requireVersion(expected);
        if(recovery&&(!accountPage()||unconfirmed))conflict();
        if(unconfirmed&&(toolOperation||unconfirmed.batch.toolOperation&&unconfirmed.raw===raw))conflict();
        if(unconfirmed?.share&&(unconfirmed.share!==share||unconfirmed.raw!==raw))conflict();
        const retry=!!share&&unconfirmed?.share===share;
        if((checkOnly&&!retry)||(share&&unconfirmed&&!retry))conflict();
        const account=accountPage();
        if(checkSource&&(!account||unconfirmed))throw Error('business_commit_unconfirmed');
        const before=JSON.parse(current.raw),after=JSON.parse(raw);
        if(gardenVisit){
          const {role,head:admitted,signal,verify}=gardenVisit;
          signal.throwIfAborted();
          verify();
          if(!account||unconfirmed||admitted.generation!==generation||admitted.sequence>stamp.sequence)conflict();
          if(!same(before.couples?.[role]?.garden,view.data.couples?.[role]?.garden))
            throw Error('garden_target_changed');
        }
        if(account&&!gardenVisit&&(!unconfirmed||unconfirmed.batch.toolOperation)){
          const next=await head();
          if(next.generation!==generation)conflict();
          if(next.sequence!==stamp.sequence||stale){
            const updated=await load(client,controller.signal,view.ranges,!view.appRows.inspectionSummary);
            if(!same(next,await head()))conflict();
            view=updated;stamp=next;stale=false;media.sync(view.data);
          }
        }
        // The local draft can predate an edit, withdrawal or a reply from another tab.
        // Validate against the very revision used by the atomic page transaction.
        let adoptedBoard;
        if(recovery){
          const recovered=await recovery(view.data,stamp);
          if(!recovered)conflict();
          const {adoptBoard,...fields}=recovered;
          if(adoptBoard)adoptedBoard=structuredClone(view.data.desktopNotes);
          // Rebuild only the recovered fields against the local baseline. The
          // ordinary three-way merge still owns unrelated changes from other tabs.
          Object.assign(after,fields);
          raw=JSON.stringify(after);
        }
        // A head refresh may have absorbed another tab's revocation or new conversation.
        // Validate the same revision that will supply the transaction sequence.
        if(checkSource?.(before,view.data)?.adoptBoard)adoptedBoard=structuredClone(view.data.desktopNotes);
        if(adoptedBoard){
          // The transaction carries no board edit. Publish the already verified board
          // with the local baseline only after the reply has committed.
          after.desktopNotes=before.desktopNotes;
          raw=JSON.stringify({...after,desktopNotes:adoptedBoard});
        }
        avatarCheck?.();
        if(account)checkTimedEdits(before,after,view.data);
        // Do not merge a stale card editor into a different active identity.
        if(account&&before.user?.identityVersion!==after.user?.identityVersion&&
          before.user?.identityVersion!==view.data.user?.identityVersion)conflict();
        if(account&&toolOperation&&before.settings.background!==after.settings.background&&
          before.settings.background!==view.data.settings.background)conflict();
        const changes=unconfirmed?.raw===raw?unconfirmed.changes:account?
          plan(view,view.data,mergePageEdits(before,after,view.data),delivery,toolOperation):plan(view,before,after,delivery);
        if(gardenVisit&&(changes.length!==1||changes[0].type!=='interaction'||changes[0].body.domain!=='couple'||
           changes[0].body.role!==gardenVisit.role))conflict();
        if(changes.length){
          const batch=retry?unconfirmed.batch:{generation,sequence:stamp.sequence,changes,...(toolOperation&&{toolOperation}),
            ...(gardenVisit&&{gardenVisit:gardenVisit.id})};
          unconfirmed={raw,changes,batch,share};
          const writeSignal=gardenVisit?AbortSignal.any([controller.signal,gardenVisit.signal]):controller.signal;
          try{await client.pageTransaction(batch,writeSignal,{retry,checkOnly});}
          catch(error){
            if(retry&&!error.rejected)error.unconfirmed=true;
            if(gardenVisit||error.rejected||(!error.unconfirmed&&share)||
              ['business_media_type_invalid','HTTP 413','FST_ERR_CTP_BODY_TOO_LARGE'].includes(error.message))unconfirmed=undefined;
            if(!gardenVisit||writeSignal.aborted)throw error;
            // Page generation conflicts precede consumption of the visit token.
            // Only a confirmed rejection can use a new page version, at most once.
            if(error.rejected&&error.status===409&&error.message==='business_generation_conflict'&&!gardenVisit.retried){
              await refreshGardenHead(gardenVisit.role,writeSignal);
              return this.commitRaw(raw,expected,{gardenVisit:{...gardenVisit,retried:true}});
            }
            if(!error.unconfirmed||error.message==='business_operation_conflict')throw error;
            // A lost response may already have committed. Query its original
            // operation and digest once more, without issuing another PUT.
            await client.pageTransaction(batch,writeSignal,{checkOnly:true});
          }
          unconfirmed=undefined;
          // A committed operation remains successful if a later writer invalidates our view.
          try{
            const previous=view;
            await refresh(changes);
            if(account)bindMediaSources(previous,after);
            // Publish the exact confirmed revision before another recovery takes the page lock.
            if(recovery&&onRecoveredAppend&&changes.every(c=>c.type==='messages'&&c.body.command.action==='append'))
              onRecoveredAppend({...stamp},changes.flatMap(c=>c.body.command.messages.map(m=>m.id)));
          }catch{stale=true;}
          if(channel&&!controller.signal.aborted&&(before.user?.identityVersion!==after.user?.identityVersion||
            changes.some(({type,body})=>type==='messages'&&
              (body.command.action==='withdraw'||body.command.action==='regenerate'||body.command.replaces?.length||body.command.withdraw?.length||body.command.patch?.bubbleIds))))channel.postMessage(null);
        }else if(!same(stamp,await head()))conflict();
        current={generation,raw,...(adoptedBoard&&{adoptedBoard})};
        return current;
      }
    };
  };
})();
