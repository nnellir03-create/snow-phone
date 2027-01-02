import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import {parse} from '../contracts.ts';
import type {LocalAccess} from '../security.ts';
import {locationUpdate as update,type LocationService} from '../b2/location-service.ts';
export {LocationService} from '../b2/location-service.ts';

export function registerLocation(app:FastifyInstance,access:LocalAccess,service:LocationService){
  const path='/api/v1/b2/location/:deviceId';
  const params=z.strictObject({deviceId:z.uuid()});
  app.get(path,(req,reply)=>{
    access.authorize(req);
    return reply.header('Cache-Control','no-store').send(service.status(parse(params,req.params).deviceId));
  });
  app.put(path,req=>{
    access.authorize(req);
    return service.save(parse(params,req.params).deviceId,parse(update,req.body));
  });
  for(const scope of ['all','device','city'] as const){
    app.delete(path+(scope==='all'?'':'/'+scope),req=>{
      access.authorize(req);
      return service.clear(parse(params,req.params).deviceId,scope);
    });
  }
}
