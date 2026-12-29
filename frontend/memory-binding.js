// A foreground selection and independent per-role channels for background shares.
function createMemoryBinding({live,preview,accountPage,route,findRole,modelClient,reset}){
  const channel=live?crypto.randomUUID():null;
  let selection,activeRole,order=0;
  function selectMemoryRole(id,renew=false){
    if(preview)return;
    // Role-neutral navigation can restore a placeholder or a deleted role.
    if(live&&!findRole(id)){
      selection=undefined;
      if(activeRole!==undefined)reset(activeRole);
      activeRole=undefined;
      return;
    }
    if(!renew&&selection&&selection.role===id)return;
    if(activeRole!==id){
      reset(activeRole);
      activeRole=id;
    }
    if(!live)return;
    const bindNow=!accountPage||!!selection?.promise;
    selection={role:id,order:++order};
    // An active channel must advance immediately to invalidate the prior role.
    if(bindNow)bindSelection(selection);
  }
  function bindSelection(current){
    const {role:id,order}=current;
    current.promise=modelClient().memoryRequest('bind',{role:id,channel,order})
      .catch(error=>{
        if(selection===current)selection=undefined;
        current.forbidden=error?.message==='memory_forbidden';
        return null;
      });
  }
  // A share can target another conversation without changing the current memory screen.
  const backgroundChannels=new WeakMap();
  async function binding(id,background=false,scope='share'){
    if(background){
      // Keep the foreground channel separate when sharing into another chat.
      if(scope==='share'&&selection&&selection.role!==id&&!selection.promise)bindSelection(selection);
      const target=findRole(id);
      if(!target)throw Error('memory_stale');
      if(!backgroundChannels.has(target))backgroundChannels.set(target,new Map());
      const channels=backgroundChannels.get(target);
      if(!channels.has(scope))channels.set(scope,crypto.randomUUID());
      return modelClient().memoryRequest('bind',{role:id,channel:channels.get(scope),order:++order});
    }
    selectMemoryRole(id);
    const current=selection;
    if(!current)throw Error('memory_stale');
    if(!current.promise)bindSelection(current);
    const ref=await current.promise;
    if(!findRole(id)){
      if(selection===current)selection=undefined;
      throw Error('memory_stale');
    }
    if(current.forbidden)throw Error('memory_forbidden');
    if(!ref||selection!==current||id!==route.roleId)throw Error('memory_stale');
    return ref;
  }
  return {selectMemoryRole,binding,invalidate(){selection=undefined;}};
}
