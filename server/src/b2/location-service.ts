import type {DatabaseSync} from 'node:sqlite';
import {z} from 'zod';
import {fail} from '../contracts.ts';

const lifetime=30*60_000;
const city=z.string().trim().min(2).max(100).regex(/^[\p{L}\p{M}\p{N} ,.'’()-]+$/u);
const fix=z.strictObject({
  latitude:z.number().min(-90).max(90),longitude:z.number().min(-180).max(180),
  accuracy:z.number().nonnegative().max(100_000_000),capturedAt:z.number().int().positive(),
  name:city.optional()
});
export const locationUpdate=z.discriminatedUnion('source',[
  z.strictObject({source:z.literal('city'),city}),
  z.strictObject({source:z.literal('device'),fix})
]);
type Row={
  city:string|null; latitude:number|null; longitude:number|null; accuracy:number|null;
  captured_at:number|null; name:string|null
};

export class LocationService {
  constructor(private readonly db:DatabaseSync,private readonly now=Date.now){
    db.exec(`CREATE TABLE IF NOT EXISTS user_locations (
      device_id TEXT PRIMARY KEY, city TEXT, latitude REAL, longitude REAL, accuracy REAL, captured_at INTEGER, name TEXT
    ) STRICT;`);
  }

  private row(deviceId:string){
    return this.db.prepare('SELECT city, latitude, longitude, accuracy, captured_at, name FROM user_locations WHERE device_id=?')
      .get(deviceId) as Row|undefined;
  }

  status(deviceId:string){
    const row=this.row(deviceId);
    const device=row?.captured_at!=null?{
      capturedAt:row.captured_at,accuracy:row.accuracy,name:row.name,
      valid:this.now()-row.captured_at<lifetime
    }:undefined;
    return {city:row?.city??undefined,device};
  }

  resolve(deviceId:string){
    const row=this.row(deviceId);
    if(!row)return;
    const device=row.latitude!=null&&row.longitude!=null&&row.captured_at!=null?
      {location:{latitude:row.latitude,longitude:row.longitude},source:'device' as const,
        capturedAt:row.captured_at,stale:this.now()-row.captured_at>=lifetime,name:row.name??undefined}:undefined;
    if(device&&!device.stale)return device;
    if(row.city)return {location:{city:row.city},source:'city' as const};
    return device;
  }

  save(deviceId:string,value:z.infer<typeof locationUpdate>){
    if(value.source==='city'){
      this.db.prepare(`INSERT INTO user_locations(device_id,city) VALUES(?,?)
        ON CONFLICT(device_id) DO UPDATE SET city=excluded.city`).run(deviceId,value.city);
    }else{
      const {latitude,longitude,accuracy,capturedAt,name}=value.fix;
      const age=this.now()-capturedAt;
      if(age < -60_000 || age>=lifetime)return fail(422,'invalid_location_timestamp');
      this.db.prepare(`INSERT INTO user_locations(device_id,latitude,longitude,accuracy,captured_at,name) VALUES(?,?,?,?,?,?)
        ON CONFLICT(device_id) DO UPDATE SET latitude=excluded.latitude,longitude=excluded.longitude,
        accuracy=excluded.accuracy,captured_at=excluded.captured_at,name=excluded.name
        WHERE user_locations.captured_at IS NULL OR excluded.captured_at>=user_locations.captured_at`)
        .run(deviceId,latitude,longitude,accuracy,capturedAt,name??null);
    }
    return this.status(deviceId);
  }

  clear(deviceId:string,scope:'all'|'device'|'city'){
    if(scope==='device'){
      this.db.prepare('UPDATE user_locations SET latitude=NULL,longitude=NULL,accuracy=NULL,captured_at=NULL,name=NULL WHERE device_id=?')
        .run(deviceId);
    }else if(scope==='city'){
      this.db.prepare('UPDATE user_locations SET city=NULL WHERE device_id=?').run(deviceId);
    }else this.db.prepare('DELETE FROM user_locations WHERE device_id=?').run(deviceId);
    return this.status(deviceId);
  }
}
