function createRelationships({state,save,localDay,appToolLocalDate,togetherSpace,go}){
function activePartner(){
  const id=state.togetherRoleId;
  return id&&state.couples?.[id]?.acceptedAt?state.roles.find(char=>char.id===id):undefined;
}
function relationshipDate(source,id){
  const space=id&&Object.hasOwn(source.couples||{},id)?source.couples[id]:undefined;
  return Number.isSafeInteger(space?.acceptedAt)&&space.acceptedAt>0&&appToolLocalDate(space.anniversary)?space.anniversary:'';
}
async function saveRelationshipDate(id,active,date){
  if(!id||id!==active||id!==activePartner()?.id||id!==togetherSpace.coupleRoleId||!Object.hasOwn(state.couples,id)||
    (date!==''&&!appToolLocalDate(date)))return false;
  const space=state.couples[id];
  if(!Number.isSafeInteger(space.acceptedAt)||space.acceptedAt<=0)return false;
  const previous=space.anniversary;
  space.anniversary=date;
  if(await save())return true;
  if(space.anniversary===date){
    if(previous===undefined)delete space.anniversary;
    else space.anniversary=previous;
  }
  return false;
}
function daysTogether(){
  const date=relationshipDate(state,activePartner()?.id);
  return date?Math.max(0,Math.round((Date.parse(localDay())-Date.parse(date))/86400000)):0;
}
function clickAnniversary(b){
  if(b.dataset.anniversaryRole){
    const id=b.dataset.anniversaryRole;
    if(relationshipDate(state,id)&&state.roles.some(item=>item.id===id)){
      state.togetherRoleId=togetherSpace.coupleRoleId=id;
      go('情侣空间');
    }
    return;
  }
  return false;
}

  return {activePartner,relationshipDate,saveRelationshipDate,daysTogether,clickAnniversary};
}
