export function groupSources<T extends Record<string,unknown>>(sources:T[]){
  const groups=new Map<string,T[]>();
  for(const source of sources){
    const id=String(source.bucket);
    const group=groups.get(id);
    if(group)group.push(source);
    else groups.set(id,[source]);
  }
  return groups;
}
