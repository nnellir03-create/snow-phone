// Project the same saved character card before each scene applies its own audience and byte budget.
export function characterCard(p:Record<string,unknown>){
  return {name:p.name||p.nickname||'Char',nickname:p.nickname,gender:p.gender,personality:p.personality,
    identity:p.identity,behavior:p.behavior,chatPrompt:p.chatPrompt,background:p.bs,relation:p.relation,prompt:p.prompt,
    foodLikes:p.foodLikes,foodDislikes:p.foodDislikes,foodReview:p.foodReview};
}
export function roleProfileFields(profile:Record<string,unknown>,budget:number):Record<string,string>{
  // Preserve short fields. Only the request gets explicitly labelled excerpts of over-budget fields.
  const fields=Object.fromEntries(Object.entries(profile).filter((entry):entry is [string,string]=>typeof entry[1]==='string'));
  const size=(value:unknown)=>Buffer.byteLength(JSON.stringify(value));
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
