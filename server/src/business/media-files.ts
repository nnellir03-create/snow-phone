import {createHash,randomUUID} from 'node:crypto';
import {createReadStream,createWriteStream} from 'node:fs';
import {link,lstat,mkdir,open,realpath,readdir,unlink} from 'node:fs/promises';
import {isAbsolute,join,resolve} from 'node:path';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {fail} from '../contracts.ts';

export const maxMediaBytes=32*1024*1024;
export const bookMime='text/plain; charset=utf-16le';
export const shaPattern=/^[a-f0-9]{64}$/;
export type MediaObject={id:string;sha256:string;mime:string;bytes:number};

function signature(mime:string,head:Buffer){
  const starts=(hex:string)=>head.subarray(0,hex.length/2).equals(Buffer.from(hex,'hex'));
  const text=(offset:number,count:number)=>head.subarray(offset,offset+count).toString('ascii');
  switch(mime){
    case 'image/png':return starts('89504e470d0a1a0a')&&text(12,4)==='IHDR';
    case 'image/jpeg':return starts('ffd8ff');
    case 'image/gif':return ['GIF87a','GIF89a'].includes(text(0,6));
    case 'image/webp':return text(0,4)==='RIFF'&&text(8,4)==='WEBP';
    case 'audio/wav':return text(0,4)==='RIFF'&&text(8,4)==='WAVE';
    case 'audio/mpeg':return text(0,3)==='ID3'||(head.length>=2&&head[0]===0xff&&(head[1]&0xe0)===0xe0);
    case 'audio/ogg':return text(0,4)==='OggS';
    case 'audio/flac':return text(0,4)==='fLaC';
    case 'audio/webm':return starts('1a45dfa3');
    case 'audio/mp4':return text(4,4)==='ftyp';
    case 'audio/aac':return head.length>=2&&head[0]===0xff&&(head[1]&0xf6)===0xf0;
    case bookMime:return head.length>=2;
    default:return false;
  }
}
export function mediaMime(value:string){
  const mime=value.split(';')[0].trim().toLowerCase();
  return mime==='audio/x-wav'?'audio/wav':mime;
}

export class MediaFiles{
  private replica?:MediaFiles;
  mirrorTo(root:string){this.replica=new MediaFiles(root);}
  readonly root:string;
  constructor(root:string){
    if(!isAbsolute(root))throw Error('Media root must be an absolute private directory');
    this.root=resolve(root);
  }
  private async directory(name:'objects'|'staging'){
    const dir=join(this.root,name);
    await mkdir(dir,{recursive:true,mode:0o700});
    if((await lstat(dir)).isSymbolicLink()||await realpath(dir)!==join(await realpath(this.root),name))
      return fail(500,'business_media_directory_invalid');
    return dir;
  }
  async path(hash:string){
    if(!shaPattern.test(hash))return fail(400,'business_media_hash_invalid');
    return join(await this.directory('objects'),hash);
  }
  async verify(item:MediaObject){
    const path=await this.path(item.sha256);
    const stat=await lstat(path);
    if(!stat.isFile()||stat.size!==item.bytes)return fail(409,'business_media_integrity');
    const digest=createHash('sha256');
    let head=Buffer.alloc(0);
    for await(const chunk of createReadStream(path)){
      const bytes=Buffer.from(chunk);
      if(head.length<32)head=Buffer.concat([head,bytes.subarray(0,32-head.length)]);
      digest.update(bytes);
    }
    if(digest.digest('hex')!==item.sha256||!signature(item.mime,head))return fail(409,'business_media_integrity');
    return path;
  }
  async publish(input:Readable,mime:string,expected?:{bytes:number;sha256:string}):Promise<MediaObject>{
    const staging=join(await this.directory('staging'),randomUUID()+'.part');
    const digest=createHash('sha256');
    let bytes=0,head=Buffer.alloc(0);
    const inspect=new Transform({transform(chunk:Buffer,_encoding,callback){
      bytes+=chunk.length;
      if(bytes>maxMediaBytes){try{fail(413,'business_media_too_large');}catch(error){callback(error as Error);}return;}
      if(head.length<32)head=Buffer.concat([head,chunk.subarray(0,32-head.length)]);
      digest.update(chunk);
      callback(null,chunk);
    }});
    try{
      await pipeline(input,inspect,createWriteStream(staging,{flags:'wx',mode:0o600}));
      const sha256=digest.digest('hex');
      if(!bytes||!signature(mime,head)||(mime===bookMime&&bytes%2!==0))return fail(400,'business_media_type_invalid');
      if(expected&&(expected.bytes!==bytes||expected.sha256!==sha256))return fail(400,'business_media_checksum_mismatch');
      const item={id:createHash('sha256').update(mime+'\0'+sha256).digest('hex'),sha256,mime,bytes};
      const file=await open(staging,'r+');
      try{await file.sync();}finally{await file.close();}
      const destination=await this.path(sha256);
      try{await link(staging,destination);}
      catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;await this.verify(item);}
      if(this.replica)await this.replica.publish(createReadStream(destination),mime,{sha256,bytes});
      return item;
    }finally{
      await unlink(staging).catch(error=>{if(error.code!=='ENOENT')throw error;});
    }
  }
  publishBytes(bytes:Buffer,mime:string){
    return this.publish(Readable.from([bytes]),mime);
  }
  async inventory(){
    return {published:(await readdir(await this.directory('objects'))).filter(name=>shaPattern.test(name)),
      unfinished:(await readdir(await this.directory('staging'))).filter(name=>name.endsWith('.part'))};
  }
  async open(item:MediaObject){
    const path=await this.path(item.sha256);
    try{
      const stat=await lstat(path);
      if(!stat.isFile()||stat.size!==item.bytes)return fail(409,'business_media_integrity');
    }catch(error){
      if((error as NodeJS.ErrnoException).code==='ENOENT')return fail(410,'business_media_missing');
      throw error;
    }
    return path;
  }
}
