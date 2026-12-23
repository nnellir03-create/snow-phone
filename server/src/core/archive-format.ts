import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {createReadStream,createWriteStream} from 'node:fs';
import {mkdir,open,readFile,stat,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';

// A service key keeps archives portable between accounts without trusting uploaded SQLite files.
const magic=Buffer.from('SNOWPHONE/1\n');
export const archiveLimit=2**31;
export async function archiveKey(root:string){
  const file=join(root,'archive.key');
  try{await writeFile(file,randomBytes(32),{flag:'wx',mode:0o600});}
  catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;}
  const key=await readFile(file);
  if(key.length!==32)throw Error('Archive key unavailable');
  return key;
}

export async function seal(key:Buffer,files:Map<string,string>,output:string){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(magic);
  async function* chunks(){
    yield magic;yield iv;
    let size=magic.length+28;
    for(const [name,path] of files){
      const bytes=(await stat(path)).size;
      const header=Buffer.from(JSON.stringify([name,bytes])+'\n');
      size+=header.length+bytes;
      if(size>archiveLimit||header.length>4096)throw Error('Archive too large');
      yield cipher.update(header);
      let seen=0;
      for await(const chunk of createReadStream(path)){
        seen+=chunk.length;
        yield cipher.update(chunk);
      }
      if(seen!==bytes)throw Error('Archive source changed');
    }
    yield cipher.final();yield cipher.getAuthTag();
  }
  await pipeline(chunks(),createWriteStream(output,{flags:'wx',mode:0o600}));
}

export async function unseal(key:Buffer,input:string,dir:string){
  const size=(await stat(input)).size,offset=magic.length+12;
  if(size<=offset+16||size>archiveLimit)throw Error('Invalid archive');
  const raw=join(dir,'verified.bin');
  const file=await open(input,'r');
  try{
    const prefix=Buffer.alloc(offset),tag=Buffer.alloc(16);
    await file.read(prefix,0,offset,0);await file.read(tag,0,16,size-16);
    if(!prefix.subarray(0,magic.length).equals(magic))throw Error('Invalid format');
    const decipher=createDecipheriv('aes-256-gcm',key,prefix.subarray(magic.length));
    decipher.setAAD(magic);decipher.setAuthTag(tag);
    await pipeline(createReadStream(input,{start:offset,end:size-17}),decipher,createWriteStream(raw,{flags:'wx',mode:0o600}));
  }finally{await file.close();}
  // Never interpret a path, database or record until authentication has completed.
  const source=await open(raw,'r'),end=size-offset-16;
  try{
    let pos=0;
    while(pos<end){
      const header=Buffer.alloc(4096);
      const {bytesRead}=await source.read(header,0,header.length,pos);
      const split=header.subarray(0,bytesRead).indexOf(10);
      if(split<0)throw Error('Invalid header');
      const [name,bytes]=JSON.parse(header.subarray(0,split).toString());
      pos+=split+1;
      if(typeof name!=='string'||!validPath(name)||!Number.isSafeInteger(bytes)||bytes<0||pos+bytes>end)
        throw Error('Invalid entry');
      const target=join(dir,...name.split('/'));
      await mkdir(dirname(target),{recursive:true,mode:0o700});
      await pipeline(bytes?createReadStream(raw,{start:pos,end:pos+bytes-1}):Readable.from([]),
        createWriteStream(target,{flags:'wx',mode:0o600}));
      pos+=bytes;
    }
  }finally{await source.close();}
}
export function validPath(name:string){
  if(/^(business\.db|models\.sqlite3|media\/objects\/[a-f0-9]{64})$/.test(name))return true;
  return /^memory\/[a-f0-9]{64}\/(owner|vault\/.+)$/.test(name)&&
    name.split('/').every(part=>part!==''&&part!=='.'&&part!=='..'&&!/[\\:\x00-\x1f]|[. ]$/.test(part));
}
