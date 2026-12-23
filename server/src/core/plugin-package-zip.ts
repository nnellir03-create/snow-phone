import {crc32,inflateRawSync} from 'node:zlib';

export function invalid():never{throw Error('plugin_invalid');}
export function unsupported():never{throw Error('plugin_unsupported');}
export function limit():never{throw Error('plugin_limit');}
export const utf8=(bytes:Buffer)=>new TextDecoder('utf-8',{fatal:true}).decode(bytes);

// Never extract to disk. The directory gives exact, bounded sizes even for streaming writers.
export function readZip(zip:Buffer){
  const u16=(i:number)=>zip.readUInt16LE(i),u32=(i:number)=>zip.readUInt32LE(i);
  let end=zip.length-22;
  while(end>=Math.max(0,zip.length-65557)&&(u32(end)!==0x06054b50||end+22+u16(end+20)!==zip.length))end--;
  if(end<Math.max(0,zip.length-65557)||u32(end+4)!==0||u16(end+8)!==u16(end+10))invalid();
  const count=u16(end+10),start=u32(end+16);
  if(count>256)limit();
  if(start+u32(end+12)!==end)invalid();
  const paths=new Set<string>(),entries=new Map<string,Buffer>(),ranges:[number,number][]=[];
  let total=0,at=start;
  for(let i=0;i<count;i++){
    if(at+46>end||u32(at)!==0x02014b50||u16(at+34)!==0)invalid();
    const flags=u16(at+8),method=u16(at+10),crc=u32(at+16),packed=u32(at+20),size=u32(at+24);
    const length=u16(at+28),local=u32(at+42),mode=u32(at+38)>>>28;
    if((flags&~0x080e)!==0||![0,8].includes(method)||![0,4,8].includes(mode))unsupported();
    total+=size;
    if(total>32*1024*1024||length>1024)limit();
    const raw=zip.subarray(at+46,at+46+length),name=utf8(raw);
    const path=name.replace(/\/$/,'');
    const key=path.normalize('NFC').toLowerCase();
    if(!raw.equals(Buffer.from(name))||/[\\:\x00-\x1f\x7f]/.test(name)||
      path.split('/').some(part=>!part||/[ .]$/.test(part))||paths.has(key))invalid();
    paths.add(key);
    if(local+30>start||u32(local)!==0x04034b50||u16(local+6)!==flags||u16(local+8)!==method||
      u16(local+26)!==length||!raw.equals(zip.subarray(local+30,local+30+length)))invalid();
    if(!(flags&8)&&(u32(local+14)!==crc||u32(local+18)!==packed||u32(local+22)!==size))invalid();
    const data=local+30+length+u16(local+28),stop=data+packed;
    if(stop>start||ranges.some(([a,b])=>local<b&&stop>a))invalid();
    ranges.push([local,stop]);
    const compressed=zip.subarray(data,stop);
    const bytes=method===8?inflateRawSync(compressed,{maxOutputLength:Math.max(1,size)}):compressed;
    if(bytes.length!==size||crc32(bytes)!==crc)invalid();
    if(name.endsWith('/')){if(size)invalid();}
    else entries.set(name,bytes);
    at+=46+length+u16(at+30)+u16(at+32);
  }
  if(at!==end)invalid();
  return entries;
}
