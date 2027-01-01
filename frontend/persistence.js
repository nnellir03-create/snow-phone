function createPersistence({legacyStore,phoneDialogs,legacy,role,localDay,dailyChange,dailyHistory,withDailyEntry,
    syncChatWithdrawals,voiceAddressText,finishMusicShare,forumText,retireHearts},linked){
const defaults = {roles:[{id:'demo',name:'初禾',nickname:'初禾',gender:'女',bs:'喜欢收集街角小店的明信片。',relation:'彼此分享日常的伴侣',personality:'温和，偶尔俏皮',permissions:{}}],messages:[{role:'demo',text:'今天有想和我分享的小事吗？',author:'char'}],posts:[],cards:['recent','note','calendar','couple'],settings:{},note:'',date:''};
let state;
let lastSaveFailure='';
let pendingStateSave=false, outstandingSaves=0, saveVersion, pendingMusicShare;
let deferredContact;
function withStateDefaults(stored){
  const value=stored||structuredClone(defaults);
  value.settings??={};
  value.roles??=[];
  value.messages??=[];
  value.posts??=[];
  value.cards??=[...defaults.cards];
  return value;
}
function reportSaveFailure(error){
  const local=legacy.failureKind(error);
  let kind=local;
  if(legacyStore.readBook&&local==='unavailable'&&error?.name!=='SecurityError'){
    const code=error?.message;
    if(/^business_(generation|revision|operation)_conflict$/.test(code))kind='version';
    else if(['session_required','csrf_invalid','HTTP 401','HTTP 403'].includes(code))kind='session';
    else if(code==='business_media_type_invalid')kind='media';
    else if(code==='HTTP 413'||code==='FST_ERR_CTP_BODY_TOO_LARGE')kind='tooLarge';
    else kind='unconfirmed';
  }
  if(lastSaveFailure===kind)return;
  lastSaveFailure=kind;
  phoneDialogs.alert({
    version:'存档版本已变化，本页更改未保存。请先复制刚编辑的内容，再刷新重试。\nThe saved version changed. Copy your edits before reloading.',
    session:'登录已失效，请先保留改动，重新登录后再保存。\nKeep your edits and sign in again before saving.',
    media:'有图片或媒体文件格式不受支持，请重新选择。\nAn unsupported media file was selected. Choose another file.',
    tooLarge:'本次提交内容过大，请减少图片后重试。\nThe upload is too large. Try fewer images.',
    unconfirmed:'未能确认服务器已保存。请保留当前页面，检查连接后重试。\nSave not confirmed. Keep this page open and retry after checking the connection.',
    corrupt:'本地存档损坏，原文已保留。更改只在本页有效。请另开同一地址的 ?maintenance=1 下载备份。\nThe original save is unreadable and has been preserved. Changes are in this tab only. Open the same address with ?maintenance=1 to download it.',
    conflict:'其他标签页已更新或恢复存档。本页更改未保存，请重新加载。\nAnother tab updated or restored the save. Your changes here were not saved. Reload this page.',
    quota:'浏览器存储配额不足，最新更改未落盘。\nStorage quota exceeded. The latest changes were not saved.',
    unavailable:'浏览器存储不可用，最新更改未落盘。\nBrowser storage is unavailable. The latest changes were not saved.'
  }[kind]);
}
try {
  saveVersion=legacyStore.readVersion();
  state=withStateDefaults(legacy.parseState(saveVersion.raw));
} catch(error) {
  state=structuredClone(defaults);
  reportSaveFailure(error);
}
window.addEventListener('beforeunload',event=>{
  if(!pendingStateSave&&!outstandingSaves&&!pendingMusicShare)return;
  event.preventDefault();
  event.returnValue='';
});
function canReadSavedState(){
  return !outstandingSaves&&!pendingStateSave;
}
const saveWaiters=new Set();
async function waitForSaves(signal){
  while(outstandingSaves){
    signal?.throwIfAborted();
    await new Promise((resolve,reject)=>{
      const stop=()=>{saveWaiters.delete(done);reject(signal.reason);};
      const done=()=>{signal?.removeEventListener('abort',stop);resolve();};
      saveWaiters.add(done);
      signal?.addEventListener('abort',stop,{once:true});
    });
  }
  signal?.throwIfAborted();
  if(pendingStateSave||pendingMusicShare)throw Error('business_commit_unconfirmed');
}
// Keep a single wake-up per session. The scheduler re-reads current grants and tasks.
function deferContact(signal,notify){
  if(canReadSavedState())return false;
  deferredContact={signal,notify};
  return true;
}
async function openInspection(active){
  await waitForSaves();
  const expected=saveVersion,prior=JSON.parse(expected.raw);
  await legacyStore.openInspection(expected,(version,fields,keys)=>{
    if(!active()||expected!==saveVersion||!canReadSavedState()||pendingMusicShare||
      keys.some(key=>!sameSource(prior[key],state[key])))return false;
    Object.assign(state,fields);
    saveVersion=version;
    return true;
  });
}
async function openConversation(id,active=()=>true){
  await waitForSaves();
  const expected=saveVersion;
  await legacyStore.openConversation(id,expected,(version,{additions,history,diaries})=>{
    const char=state.roles.find(row=>row.id===id);
    if(!active()||!char||saveVersion!==expected||!canReadSavedState()||pendingMusicShare)return false;
    if(diaries){
      const prior=JSON.parse(expected.raw).roles.find(row=>row.id===id);
      if(!sameSource(char.chatDaily?.diaries,prior?.chatDaily?.diaries))return false;
      char.chatDaily.diaries=diaries;
    }
    state.messages.unshift(...additions);
    (state.callHistory??=[]).push(...history);
    saveVersion=version;
    return true;
  });
}
async function earlierMessages(id,active=()=>true){
  await waitForSaves();
  const expected=saveVersion;
  await legacyStore.earlierMessages(id,expected,(version,rows)=>{
    if(!active()||saveVersion!==expected||!canReadSavedState()||pendingMusicShare)return false;
    state.messages.unshift(...rows);
    saveVersion=version;
    return true;
  });
}
// An accepted background arrival can only append proactive replies or update
// notes and invitations. It cannot change the user's qualifying spark days.
const sparkSources=new WeakMap();
function bindBackgroundContacts(refresh){
  return legacyStore.onBackgroundContact?.((before,version,rows,board,invite,garden)=>{
    if(saveVersion!==before||pendingStateSave||outstandingSaves||pendingMusicShare||
      rows.some(m=>!state.roles.some(r=>r.id===m.role)||state.messages.some(old=>old.id===m.id)))return false;
    const stored=(board||invite||garden)&&JSON.parse(before.raw);
    if(garden&&(state.coupleDesktopRoleId!==garden.role||!state.couples?.[garden.role]?.acceptedAt||
      !sameSource(state.couples[garden.role].garden,stored.couples?.[garden.role]?.garden)))return false;
    if(invite){
      const space=state.couples?.[invite.role];
      if(state.togetherRoleId!==invite.role||invite.invitation.day!==localDay()||!space?.acceptedAt||
        !sameSource(space.invitation,stored.couples?.[invite.role]?.invitation))return false;
    }
    if(board){
      if(!sameSource(state.desktopNotes||[],stored.desktopNotes||[])||
        !sameSource(state.desktopNotePlan,stored.desktopNotePlan))return false;
      Object.assign(state,board);
    }
    sparkSources.set(version,sparkSources.get(before)??before);
    saveVersion=version;
    if(invite)state.couples[invite.role].invitation=invite.invitation;
    if(garden)state.couples[garden.role].garden=garden.garden;
    state.messages.push(...rows);
    queueMicrotask(()=>refresh(rows,board,invite,garden));
    return true;
  });
}
function finishPageSave(){
  outstandingSaves--;
  if(!outstandingSaves){
    for(const done of saveWaiters)done();
    saveWaiters.clear();
  }
  if(!deferredContact||!canReadSavedState())return;
  const {signal,notify}=deferredContact;
  deferredContact=undefined;
  if(!signal.aborted)notify(signal);
}
function refreshDaily(onChange){
  if(!canReadSavedState())return;
  return legacyStore.withSaveLock(async()=>{
    const prior=saveVersion;
    saveVersion=await legacyStore.dailyRefresh(prior,state,canReadSavedState);
    if(prior!==saveVersion)onChange();
  });
}
// Called under the existing save lock, including immediately after commitRaw.
async function readWithdrawals(checkRemote,onChange){
  const result=await legacyStore.chatWithdrawals?.(saveVersion,checkRemote,state.user?.identityVersion);
  if(!result)return;
  saveVersion=result.version;
  onChange(result);
}
let rolePermissionCommit;
async function changeRolePermission(input){
  const char=role(),feature=linked.ui.permissionNames.find(([id])=>id===input.dataset.featureId);
  if(!feature||String(feature[1])!==input.dataset.permission)return;
  const key=feature[1],enabled=input.checked;
  const previous=char.permissions?.[key]===true;
  input.checked=previous;
  if(rolePermissionCommit||previous===enabled)return;
  const controls=[...linked.ui.view.querySelectorAll('[data-permission]')];
  for(const control of controls)control.disabled=true;
  outstandingSaves++;
  try{
    rolePermissionCommit=legacyStore.withSaveLock(async()=>{
      legacyStore.prepare?.(state);
      if(!state.roles.includes(char)||pendingStateSave)throw Error('permission_conflict');
      const permissions={...char.permissions,[key]:enabled};
      const roles=state.roles.map(r=>r===char?{...r,permissions}:r);
      saveVersion=await legacyStore.commitRaw(JSON.stringify({...state,roles}),saveVersion);
      char.permissions=permissions;
      if(linked.ui.accountMode&&enabled&&(key===11||key===12)){
        const kind=key===11?'schedule':'diary',now=new Date();
        dailyChange(char)[kind]=new WeakSet(dailyHistory(char,kind,localDay(now),now));
      }
    });
    await rolePermissionCommit;
  }catch{
    phoneDialogs.alert(enabled?voiceAddressText('未能确认授权，请刷新后核对。','Permission change unconfirmed. Reload to check.'):
      voiceAddressText('未能确认撤权，原权限可能仍有效。请刷新后核对。','Revocation unconfirmed. The permission may still be active. Reload to check.'));
  }finally{
    rolePermissionCommit=undefined;
    finishPageSave();
    for(const control of controls)control.disabled=false;
    if(role()===char){
      const current=linked.ui.view.querySelector('[data-permission="'+key+'"]');
      if(current)current.checked=char.permissions?.[key]===true;
    }
  }
}
async function save(avatarUpdate,onSaveError){
  return saveState({avatarUpdate,onSaveError});
}
// Account projections can return the same fields in a different order after a refresh.
function sameSource(a,b,confirmed=false){
  if(confirmed&&typeof b==='string'&&/^(?:snow-phone|nellie)-media:[a-f0-9]{64}$/.test(b))
    return legacyStore.matchesSourceMedia(a,b);
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  // JSON omits undefined object fields such as a photo's kind or an activity's note.
  // Preserve array positions and every stored value, including null, false and zero.
  const fields=value=>Array.isArray(value)?Object.keys(value):Object.keys(value).filter(key=>value[key]!==undefined);
  const keys=fields(a);
  return keys.length===fields(b).length&&keys.every(key=>Object.hasOwn(b,key)&&sameSource(a[key],b[key],confirmed));
}
function conversationSource(data,role,staged=[]){
  const {chatDaily,chatInsights,...profile}=data.roles.find(row=>row.id===role)||{};
  // A newly created role has no daily fields yet. SQLite materializes empty collections
  // and returns conversation rows in chronological order rather than insertion order.
  const messages=data.messages.filter(row=>row.role===role&&!staged.includes(row));
  const settings={...data.settings};
  // The background colour is a display preference. Uploaded wallpaper uses chatWallpaper.
  delete settings.background;
  return [data.user??null,settings,profile,chatInsights??null,chatDaily?.schedule??null,chatDaily?.diaries??[],
    messages.length,Object.fromEntries(messages.map(row=>[row.id,row]))];
}
// Only a newly prepended independent note can supersede an optional attachment.
// Edits, removals, ordinary board writes and role changes remain conflicts.
function newIndependentNote(before,latest,role){
  const old=before.desktopNotes||[],notes=latest.desktopNotes||[];
  const prior=new Set(old.map(note=>note.id));
  const added=notes.filter(note=>!prior.has(note.id));
  return added.length&&added.every(note=>note.source==='independent-note'&&note.roleId===role&&note.id)&&
    sameSource(notes,[...added,...old].slice(0,30))&&sameSource(before.desktopNotePlan,latest.desktopNotePlan);
}
function privateReplyCheck({char,message,replies,turnId,attemptId,board,sourceVersion,signal,session,
    localReply,oldInsights,oldReaction,stagedInsights,stagedReaction},raw){
  const original=JSON.parse(sourceVersion.raw),id=char.id;
  const source=data=>[conversationSource(data,id,replies),data.coupleDesktopRoleId];
  // A previous voice receipt can settle locally during the model request. Only
  // advance that receipt's output. All message input, ownership and remote
  // media references still have to match the original source below.
  const pendingVoice=original.messages.filter(row=>row.role===id&&row.author==='char'&&row.id&&!row.revoked&&
    row.charMedia?.kind==='voice'&&row.charMedia.status==='pending'&&row.charMedia.id&&!row.generatedVoice);
  const note=board&&state.desktopNotes?.find(row=>row.roleId===id&&row.sourceTurn===turnId);
  return (saved,latest,retry=false)=>{
    for(const row of pendingVoice){
      const settled=saved.messages.find(m=>m.role===id&&m.id===row.id&&m.charMedia?.id===row.charMedia.id);
      const status=settled?.charMedia.status;
      if(status==='done'&&settled.charMedia.generated&&settled.generatedVoice?.base64){
        row.generatedVoice=settled.generatedVoice;
        row.charMedia.generated=true;
        row.charMedia.status=status;
      }else if(status==='failed'||status==='cancelled')row.charMedia.status=status;
    }
    const expected=source(original);
    // Unstage only this answer's two local effects when comparing its original input.
    const question={...message};
    if(oldReaction===undefined)delete question.aiReaction;else question.aiReaction=oldReaction;
    const live={...state,roles:[{...char,chatInsights:oldInsights}],messages:state.messages.map(row=>row===message?question:row)};
    if(signal.aborted||session?.aborted||session!==globalThis.snowAccount?.signal||
       retry&&(pendingStateSave||pendingMusicShare||outstandingSaves!==1||raw!==JSON.stringify(state))||
       !state.roles.includes(char)||!state.messages.includes(message)||message.revoked||
       char.chatInsights!==stagedInsights||message.aiReaction!==stagedReaction||
       sourceVersion.generation!==saveVersion.generation||![saved,live].every(data=>sameSource(source(data),expected))||
       !sameSource(expected,source(latest),true)||
       !saved.messages.some(m=>m.id===message.id&&m.author==='user'&&m.role===id&&m.turnId===turnId&&!m.revoked)||
       saved.messages.some(m=>m.role===id&&m.author==='char'&&(m.turnId===turnId||m.attemptId===attemptId))||
       board&&!note)throw Error('business_revision_conflict');
    const arrival=newIndependentNote(original,latest,id);
    if((board||arrival&&localReply)&&[saved,latest].some(data=>!sameSource(data.desktopNotes||[],original.desktopNotes||[]))){
      if(!arrival||!sameSource(saved.desktopNotes||[],original.desktopNotes||[])&&
        !sameSource(saved.desktopNotes,latest.desktopNotes))throw Error('business_revision_conflict');
      if(!retry)return {adoptBoard:true};
      // Rebuild only this turn's validated changes on the saved baseline. Never
      // replay a tool or copy unrelated local edits from the staged snapshot.
      const messages=saved.messages.map(row=>row.id===message.id&&row.role===id&&stagedReaction!==oldReaction?
        {...row,aiReaction:stagedReaction}:row);
      const fields={adoptBoard:true,messages:[...messages,...replies]};
      if(stagedInsights!==oldInsights)fields.roles=saved.roles.map(row=>row.id===id?{...row,chatInsights:stagedInsights}:row);
      return fields;
    }
    // Reuse only the generated bubbles and attached note after a confirmed rejection.
    if(retry)return {messages:[...saved.messages,...replies],...(note&&{desktopNotes:[note,...saved.desktopNotes||[]].slice(0,30)})};
  };
}
function checkGeneratedSource({role,permissions,habit},guard){
  return (before,latest)=>{
    guard?.();
    const char=latest.roles.find(row=>row.id===role);
    if(!char||permissions.some(key=>char.permissions?.[key]!==true))throw Error('tool_permission_denied');
    const input=data=>[conversationSource(data,role),habit&&data.coupleDesktopRoleId,habit&&data.habitWakeups?.[role]];
    if(!sameSource(input(before),input(latest),true))throw Error('business_revision_conflict');
  };
}
async function saveState({avatarUpdate,roleEdit,musicShare,dailyUpdate,delivery,privateReply,undoNote,source,identityEdit,manualEdit,onRejected,onSaveError}){
  if(rolePermissionCommit)await rolePermissionCommit.catch(()=>{});
  outstandingSaves++;
  let confirmedShare;
  try {
    await legacyStore.withSaveLock(async()=>{
      // Snapshot only after earlier writes have published their confirmed changes.
      legacyStore.prepare?.(state);
      if(musicShare||pendingMusicShare){
        const intent=pendingMusicShare||musicShare;
        if(musicShare&&intent!==musicShare)throw Error('business_operation_conflict');
        const {message}=intent;
        if(state.messages.some(m=>m.id===message.id))return;
        try{
          // A normal save can check a receipt, but only a deliberate retry may issue the PUT again.
          saveVersion=legacyStore.commitMusicShare?
            await legacyStore.commitMusicShare(message,saveVersion,!musicShare):
            await legacyStore.commitRaw(JSON.stringify({...state,messages:[...state.messages,message]}),saveVersion);
        }catch(error){
          pendingMusicShare=error.unconfirmed?intent:undefined;
          throw error;
        }
        pendingMusicShare=undefined;
        const later=state.messages.findIndex((m,i)=>i>=intent.position&&m.role===message.role);
        state.messages.splice(later<0?state.messages.length:later,0,message);
        confirmedShare={message,session:intent.session,reply:later<0&&(legacyStore.canReplyToShare?.(message)??true)};
        if(musicShare)return;
      }
      if(identityEdit){
        if(state.user!==identityEdit.before)throw Error('business_revision_conflict');
        const user=identityEdit.user;
        saveVersion=await legacyStore.commitRaw(JSON.stringify({...state,user}),saveVersion);
        state.user=user;
        linked.modelRequestsApi.avatarModelCache=undefined;
        return;
      }
      if(dailyUpdate){
        const {char,kind,entry,current}=dailyUpdate;
        if(!current())throw Error('daily_state_changed');
        const chatDaily=withDailyEntry(char,kind,entry);
        const snapshot={...state,roles:state.roles.map(role=>role===char?{...role,chatDaily}:role)};
        legacyStore.prepare?.(snapshot);
        const checkSource=checkGeneratedSource(dailyUpdate.source,()=>{if(!current())throw Error('daily_state_changed');});
        saveVersion=await legacyStore.commitRaw(JSON.stringify(snapshot),saveVersion,{checkSource});
        char.chatDaily=chatDaily;
        dailyUpdate.onCommit?.(saveVersion);
        return;
      }
      if(!avatarUpdate){
        let snapshot=state,current,record;
        if(roleEdit){
          const {draft}=roleEdit;
          current=state.roles.find(r=>r.id===draft.id);
          if(!current&&roleEdit.editing)throw Error('business_revision_conflict');
          record={...(current||{permissions:{}}),...draft};
          const roles=current?state.roles.map(r=>r===current?record:r):[...state.roles,record];
          snapshot={...state,roles};
        }
        // Stage the edit under the save lock. A missing receipt must not leak it into a later save.
        if(manualEdit)snapshot={...state,...manualEdit()};
        const raw=JSON.stringify(snapshot);
        const checkSource=privateReply?privateReplyCheck(privateReply,raw):source&&checkGeneratedSource(source);
        const options=checkSource?{checkSource}:delivery?{delivery}:undefined;
        const stagedBoard=state.desktopNotes;
        try{saveVersion=await legacyStore.commitRaw(raw,saveVersion,options);}
        catch(error){
          if(!error.rejected||error.unconfirmed||error.status!==409)throw error;
          // A definitive quota rejection rolled back the whole batch. Keep the reply and
          // its original source checks, dropping only this turn's optional board entry.
          if(error.message==='note_unavailable'&&undoNote&&outstandingSaves===1&&raw===JSON.stringify(state)){
            undoNote();
            const retry=JSON.stringify(state);
            const verify=privateReply&&privateReplyCheck({...privateReply,board:false},retry);
            saveVersion=await legacyStore.commitRaw(retry,saveVersion,{delivery,checkSource:verify||undefined});
          }else{
            if(!privateReply?.localReply||error.message!=='business_generation_conflict')throw error;
            const saved=legacyStore.readState();
            saveVersion=await legacyStore.commitRaw(JSON.stringify(saved),saveVersion,{recovery:latest=>{
              const fields=checkSource(saved,latest,true);
              if(!fields.adoptBoard&&!privateReply.canRetry)throw error;
              return fields;
            }});
          }
        }
        if(privateReply&&state.desktopNotes===stagedBoard&&saveVersion.adoptedBoard)
          state.desktopNotes=saveVersion.adoptedBoard;
        if(manualEdit)Object.assign(state,manualEdit());
        await syncChatWithdrawals(false);
        if(roleEdit){
          if(current)Object.assign(current,roleEdit.draft);
          else state.roles.push(record);
          roleEdit.saved=current||record;
        }
        return;
      }
      const {char,image,guard,verifySession,avatarCheck}=avatarUpdate;
      guard();
      await verifySession();
      guard();
      if(outstandingSaves!==1||pendingStateSave)throw Error('avatar_save_conflict');
      const base=avatarCheck?legacyStore.readState():state;
      const roles=base.roles.map(role=>role.id===char.id?{...role,avatar:image}:role);
      saveVersion=await legacyStore.commitRaw(JSON.stringify({...base,roles}),saveVersion,{avatarCheck});
      char.avatar=image;
    });
    retireHearts?.();
    if(!musicShare){
      lastSaveFailure='';
      pendingStateSave=false;
    }
    return true;
  }catch(error){
    onSaveError?.(error);
    if(identityEdit){identityEdit.error=error.message;return false;}
    if(musicShare||dailyUpdate)return false;
    if(avatarUpdate)return false;
    if(roleEdit&&['business_media_type_invalid','HTTP 413','FST_ERR_CTP_BODY_TOO_LARGE'].includes(error.message)){
      roleEdit.error=error.message==='business_media_type_invalid'?
        forumText('服务器无法识别本次提交的图片格式。请重新选择头像或参考图，也可以取消选择后保存。','Image format rejected. Reselect or clear the avatar or reference images and retry.'):
        forumText('本次提交的总大小过大，请减少参考图或更换较小的图片。','The upload is too large. Try fewer or smaller images.');
      return false;
    }
    // A missing server receipt is not a rejection. Keep that operation for reconciliation.
    if(onRejected&&(!legacyStore.readBook||error.rejected))onRejected();
    else pendingStateSave=true;
    reportSaveFailure(error);
    return false;
  }finally{
    finishPageSave();
    if(confirmedShare)finishMusicShare(confirmedShare);
  }
}
function initWallet(settleWalletRecord,openingDate){
if(!state.wallet){
  // Apps can read the opening balance. Only assigning a wallet includes it in a save.
  const preview=settleWalletRecord(undefined,openingDate);
  Object.defineProperty(state,'wallet',{configurable:true,enumerable:false,
    get(){return preview;},
    set(value){Object.defineProperty(this,'wallet',{configurable:true,enumerable:true,writable:true,value});}
  });
}
}
function walletRollback(full=false){
  const snapshot=full?structuredClone(state):state;
  // Preserve the non-enumerable opening balance as well as existing ledgers.
  const before=Object.getOwnPropertyDescriptor(state,'wallet');
  return ()=>{state=snapshot;Object.defineProperty(state,'wallet',before);};
}
// Publish only the confirmed change. Never replay the original request or a tool frame.
async function saveRecoveredTask(signal,check,changes,delivery,verifySource,onRecoveredAppend,noteRole){
  if(signal?.aborted)return false;
  return legacyStore.withSaveLock(async()=>{
    if(signal?.aborted||pendingStateSave||pendingMusicShare||!await check(state))return false;
    const saved=legacyStore.readState();
    if(!await check(saved)||signal?.aborted)return false;
    const raw=JSON.stringify({...saved,...changes(saved)});
    const commit=retry=>legacyStore.commitRaw(raw,saveVersion,{delivery,onRecoveredAppend,
      recovery:async (latest,stamp)=>{
        if(signal?.aborted||verifySource&&!await verifySource(stamp)||!await check(latest)||!await check(state)||signal?.aborted)return false;
        const adopt=noteRole&&newIndependentNote(saved,latest,noteRole)&&sameSource(saved.desktopNotes,state.desktopNotes);
        if(retry&&!adopt)return false;
        const fields=changes(saved,latest);
        return adopt?{...fields,adoptBoard:true}:fields;
      }});
    try{saveVersion=await commit(false);}
    catch(error){
      if(!noteRole||!error.rejected||error.unconfirmed||error.status!==409||error.message!=='business_generation_conflict')throw error;
      saveVersion=await commit(true);
    }
    if(await check(state)){
      Object.assign(state,changes(state));
      if(saveVersion.adoptedBoard)state.desktopNotes=saveVersion.adoptedBoard;
    }
    return true;
  });
}
// A generated visit owns only the target garden. Do not bring unrelated open editors
// or pending local changes into its one-shot transaction.
async function commitGarden(fields,guard){
  const visit=guard.gardenVisit,{role,signal}=visit;
  await waitForSaves(signal);
  outstandingSaves++;
  try{
    await legacyStore.withSaveLock(async()=>{
      signal.throwIfAborted();
      guard();
      if(outstandingSaves!==1||pendingStateSave||pendingMusicShare)throw Error('tool_state_conflict');
      const current=state.couples[role],saved=legacyStore.readState(),target=saved.couples?.[role];
      if(!target||JSON.stringify(target.garden)!==visit.before)throw Error('garden_target_changed');
      const garden=fields.couples[role].garden;
      target.garden=garden;
      saveVersion=await legacyStore.commitRaw(JSON.stringify(saved),saveVersion,{gardenVisit:{...visit,verify:guard}});
      if(state.couples[role]===current&&JSON.stringify(current.garden)===visit.before)
        state.couples={...state.couples,[role]:{...current,garden}};
    });
  }finally{finishPageSave();}
}
async function commitAppToolFields(fields,guard){
  if(guard.gardenVisit)return commitGarden(fields,guard);
  if(outstandingSaves||pendingStateSave)throw Error('tool_state_conflict');
  const expected=saveVersion;
  const before=JSON.stringify(state);
  legacyStore.prepare?.({...state,...fields});
  const raw=JSON.stringify({...state,...fields});
  outstandingSaves++;
  try{
    await legacyStore.withSaveLock(async()=>{
      guard();
      if(guard.permit){await guard.permit();guard();}
      if(outstandingSaves!==1||saveVersion!==expected||JSON.stringify(state)!==before)throw Error('tool_state_conflict');
      const checkSource=guard.source&&checkGeneratedSource(guard.source,guard);
      saveVersion=await legacyStore.commitRaw(raw,expected,{toolOperation:guard.pageOperation,checkSource});
      if(fields.settings?.background&&legacyStore.confirmedBackground){
        let actual;
        try{actual=legacyStore.confirmedBackground();}catch{throw Error('theme_receipt_missing');}
        if(actual!==fields.settings.background)throw Error('theme_receipt_missing');
      }
      Object.assign(state,fields);
    });
  }finally{finishPageSave();}
}

function removeDesktopPlan(){delete state.desktopNotePlan;}
// Keep each feature's view live across a wallet rollback. Nested messages,
// roles and media keep their original identity. Only declared keys can be replaced.
function fields(read,replace=''){
  const result={};
  for(const key of read.split(' ').filter(Boolean)){
    Object.defineProperty(result,key,{enumerable:true,get:()=>state[key]});
  }
  for(const key of replace.split(' ').filter(Boolean)){
    Object.defineProperty(result,key,{enumerable:true,get:()=>state[key],set:value=>{state[key]=value;}});
  }
  return Object.preventExtensions(result);
}

  return {reportSaveFailure,changeRolePermission,save,saveState,walletRollback,saveRecoveredTask,waitForSaves,
    commitAppToolFields,initWallet,fields,removeDesktopPlan,deferContact,bindBackgroundContacts,openInspection,openConversation,earlierMessages,refreshDaily,readWithdrawals,
    get lastSaveFailure(){return lastSaveFailure;},
    get pendingStateSave(){return pendingStateSave;},
    get outstandingSaves(){return outstandingSaves;},
    get saveVersion(){return saveVersion;},
    get sparkVersion(){return sparkSources.get(saveVersion)??saveVersion;},
    get pendingMusicShare(){return pendingMusicShare;},
    get rolePermissionCommit(){return rolePermissionCommit;}};
}
