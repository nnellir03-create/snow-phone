function createPersona({name,userPersona}){
function chatPersona(char){
  return {...characterPersona(char),...userPersona()};
}
function characterPersona(char){
  const budget=18000;
  const profile={name:char.name||name(char),nickname:char.nickname,gender:char.gender,personality:char.personality,identity:char.identity,behavior:char.behavior,chatPrompt:char.chatPrompt,
        relation:char.relation,prompt:char.prompt,background:char.bs,foodLikes:char.foodLikes,foodDislikes:char.foodDislikes,foodReview:char.foodReview};
  const encoder=new TextEncoder();
  // Preserve short fields. Only the request gets explicitly labelled excerpts of over-budget fields.
  const fields=Object.fromEntries(Object.entries(profile).filter(([,v])=>typeof v==='string'));
  const size=value=>encoder.encode(JSON.stringify(value)).length;
  if(size(fields)<=Math.min(budget,16000))return fields;
  const bytes=Object.entries(fields).map(([key,value])=>({key,value,cost:size(value)}));
  for(const {key,value} of bytes.sort((a,b)=>b.cost-a.cost)){
    if(value.length<=16000&&size(fields)<=budget)continue;
    if(value.length<=960)continue;
    delete fields[key];
    const first=Array.from(value.slice(0,800)).slice(0,320).join('');
    const last=Array.from(value.slice(-800)).slice(-320).join('');
    fields[key+'StartExcerpt']=first;
    fields[key+'EndExcerpt']=last;
  }
  return fields;
}

  return {chatPersona,characterPersona};
}
