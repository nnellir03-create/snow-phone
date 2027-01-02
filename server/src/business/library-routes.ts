import {createReadStream} from 'node:fs';
import {createHmac,randomBytes} from 'node:crypto';
import type {FastifyInstance,FastifyReply,FastifyRequest} from 'fastify';
import {Readable} from 'node:stream';
import {z} from 'zod';
import type {LocalAccess} from '../security.ts';
import {fail,parse} from '../contracts.ts';
import {id,revision,payload as value} from './route-fields.ts';
import {ownerKinds,type LibraryRepository,type OwnerKind} from './library-repository.ts';
import {bookMime,maxMediaBytes,mediaMime,shaPattern,type MediaObject} from './media-files.ts';

const hash=z.string().regex(shaPattern);
const cacheSecret=randomBytes(32);
const operation=z.strictObject({operationId:z.uuid(),id});
const paging=z.strictObject({after:z.coerce.number().int().min(-1).default(-1),limit:z.coerce.number().int().min(1).max(100).default(30)});
const upload=z.strictObject({mime:z.string().max(64),kind:z.enum(['book','media']),bytes:z.coerce.number().int().min(1).max(maxMediaBytes),sha256:hash});
const create=operation.extend({book:value,bodyId:hash});
const update=operation.extend({expectedRevision:revision,version:hash,position:value,discussion:z.array(z.unknown()).max(5000).optional()});
const ownerKey=z.strictObject({kind:z.enum(ownerKinds),id,sub:z.string().max(1024)});
const attachment=z.strictObject({operationId:z.uuid(),expectedRevision:revision,objectId:hash,
  owner:ownerKey,
  field:z.array(z.string().min(1).max(128)).min(1).max(16)});

async function sendFile(reply:FastifyReply,repo:LibraryRepository,item:MediaObject,req:FastifyRequest){
  const path=await repo.files.open(item);
  const etag='"'+item.sha256+'"';
  let range=req.headers.range;
  reply.type(item.mime).header('Accept-Ranges','bytes').header('Cache-Control','private, no-store')
    .header('X-Content-Type-Options','nosniff').header('ETag',etag);
  if(item.mime.startsWith('image/')||item.mime.startsWith('audio/')){
    if(range&&req.headers['if-range']!==undefined&&req.headers['if-range']!==etag)range=undefined;
    if(!range){
      // A reference can be replaced or revoked. Validate access and the current file on every reuse.
      reply.header('Vary','Cookie, X-SP-Account');
      const account=req.headers['x-sp-account'];
      if(req.headers['x-sp-cache']==='1'&&typeof account==='string'){
        const key=createHmac('sha256',cacheSecret).update(JSON.stringify([account,req.url,etag])).digest('base64');
        reply.header('X-SP-Media-Key',key);
      }
      const validator=req.headers['if-none-match'];
      if(validator?.trim()==='*'||validator?.split(',').some(tag=>tag.trim().replace(/^W\//,'')===etag))
        return reply.code(304).send();
    }
  }
  if(!range)return reply.header('Content-Length',item.bytes).send(createReadStream(path));
  const match=/^bytes=(\d*)-(\d*)$/.exec(range);
  let start=0,end=item.bytes-1;
  if(match?.[1]){
    start=Number(match[1]);
    if(match[2])end=Math.min(end,Number(match[2]));
  }else if(match?.[2]&&Number(match[2])>0)start=Math.max(0,item.bytes-Number(match[2]));
  else return reply.code(416).header('Content-Range','bytes */'+item.bytes).send();
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end)
    return reply.code(416).header('Content-Range','bytes */'+item.bytes).send();
  return reply.code(206).header('Content-Range',`bytes ${start}-${end}/${item.bytes}`)
    .header('Content-Length',end-start+1).send(createReadStream(path,{start,end}));
}

export function registerLibraryRoutes(app:FastifyInstance,access:LocalAccess,repo:LibraryRepository){
  const prefix='/api/v1/business';
  app.addContentTypeParser('application/octet-stream',(_req,payload,done)=>done(null,payload));
  app.get(prefix+'/books',req=>{
    access.authorize(req);
    const {limit,after}=parse(paging,req.query);
    return repo.shelf(after,limit);
  });
  app.get(prefix+'/book',req=>{
    access.authorize(req);
    return repo.readBook(parse(z.strictObject({id}),req.query).id);
  });
  app.get(prefix+'/book-body',async(req,reply)=>{
    access.authorize(req);
    const query=parse(z.strictObject({id,version:hash}),req.query);
    return sendFile(reply,repo,repo.body(query.id,query.version),req);
  });
  app.put(prefix+'/book',{bodyLimit:2*1024*1024},async req=>{
    access.authorize(req);
    const input=parse(create,req.body);
    if(Object.hasOwn(input.book,'text')||Object.hasOwn(input.book,'cover')||
      typeof input.book.title!=='string'||!input.book.title.trim())return fail(400,'business_book_metadata_invalid');
    const body=repo.uploadedBook(input.bodyId);
    await repo.files.verify(body);
    access.authorize(req);
    return repo.createBook(input.operationId,input.id,input.book,body);
  });
  app.put(prefix+'/reading',{bodyLimit:4*1024*1024},req=>{
    access.authorize(req);
    const input=parse(update,req.body);
    return repo.updateReading(input.operationId,input.id,input.expectedRevision,input.version,input.position,input.discussion);
  });
  app.delete(prefix+'/book',req=>{
    access.authorize(req);
    const input=parse(operation.extend({expectedRevision:revision}),req.body);
    return repo.deleteBook(input.operationId,input.id,input.expectedRevision);
  });
  app.put(prefix+'/media-upload',async req=>{
    access.authorize(req);
    const input=parse(upload,req.query);
    if(!(req.body instanceof Readable))return fail(400,'business_media_body_invalid');
    repo.requireActive();
    const mime=input.kind==='book'?bookMime:mediaMime(input.mime);
    if(input.kind==='media'&&!(mime.startsWith('image/')||mime.startsWith('audio/')))return fail(400,'business_media_type_invalid');
    const file=await repo.files.publish(req.body,mime,input);
    access.authorize(req);
    return repo.registerUpload(file);
  });
  app.put(prefix+'/media-reference',async req=>{
    access.authorize(req);
    const input=parse(attachment,req.body);
    const owner={...input.owner,kind:input.owner.kind as OwnerKind};
    const file=repo.uploadedMedia(input.objectId);
    await repo.files.verify(file);
    access.authorize(req);
    return repo.setReference(input.operationId,owner,input.field,input.expectedRevision,file);
  });
  app.get(prefix+'/media-references',req=>{
    access.authorize(req);
    return repo.references(parse(ownerKey,req.query));
  });
  app.get(prefix+'/media-reference',req=>{
    access.authorize(req);
    return repo.describe(parse(z.strictObject({id:hash}),req.query).id);
  });
  app.get(prefix+'/media',async(req,reply)=>{
    access.authorize(req);
    return sendFile(reply,repo,repo.content(parse(z.strictObject({id:hash}),req.query).id),req);
  });
  app.get(prefix+'/reading-annotations',req=>{
    access.authorize(req);
    const {role,after,limit}=parse(paging.extend({role:id}),req.query);
    return repo.annotations(role,after,limit);
  });
  app.get(prefix+'/library-archive',req=>{
    access.authorize(req);
    const {after,limit}=parse(paging,req.query);
    return repo.archive(after,limit);
  });
}
