export type Metadata={title?:string;summary?:string};

// Keep third-party text out of instructions and schemas. Each array corresponds
// to the tool IDs in the same package. Share the discovery budget across tools.
export function pluginCatalog(opened:{package:string;tools:string[]}[],definitions:readonly {name:string;pluginMetadata?:Metadata}[]){
  const ids=opened.find(p=>p.package==='plugins')?.tools;
  if(!ids)return;
  const catalog=ids.map(name=>definitions.find(d=>d.name===name)?.pluginMetadata);
  if(!catalog.some(Boolean))return;
  for(let limit=256;limit>=1;limit>>=1){
    const excerpt=(text?:string)=>Array.from(text??'').slice(0,limit).join('');
    const untrustedPluginData={
      titles:catalog.map(entry=>excerpt(entry?.title)),
      summaries:catalog.map(entry=>excerpt(entry?.summary))
    };
    if(Buffer.byteLength(JSON.stringify({opened,untrustedPluginData}))<=3584)return untrustedPluginData;
  }
}
