import {z} from 'zod';
import {abortable, EndpointPolicy, httpsTransport, readBody, type Transport} from '../upstream.ts';

const latitude=z.number().min(-90).max(90);
const longitude=z.number().min(-180).max(180);
const city=z.string().trim().min(2).max(100).regex(/^[\p{L}\p{M}\p{N} ,.'’()-]+$/u);
const locationSchema=z.union([
  z.strictObject({city}),
  z.strictObject({latitude,longitude})
]);
export const weatherPreference=z.strictObject({enabled:z.boolean(),location:locationSchema.optional()});
type Preference=z.infer<typeof weatherPreference>;

const localTime=z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
const measure=z.number().nullish();
const forecast=z.object({
  timezone:z.string().max(64),
  current:z.object({time:localTime,temperature_2m:measure,apparent_temperature:measure,
    relative_humidity_2m:measure,wind_speed_10m:measure,weather_code:measure}),
  hourly:z.object({time:z.array(localTime),temperature_2m:z.array(measure),
    precipitation_probability:z.array(measure),weather_code:z.array(measure)}).optional(),
  daily:z.object({time:z.array(z.string()),temperature_2m_max:z.array(measure),
    temperature_2m_min:z.array(measure)}).optional()
});
const locations=z.object({results:z.array(z.object({name:z.string().max(100),admin1:z.string().max(100).optional(),
  country:z.string().max(100).optional(),latitude,longitude})).optional()});
const conditions:Record<number,string>={
  0:'Clear sky',1:'Mainly clear',2:'Partly cloudy',3:'Overcast',45:'Fog',48:'Depositing rime fog',
  51:'Light drizzle',53:'Moderate drizzle',55:'Dense drizzle',56:'Light freezing drizzle',57:'Dense freezing drizzle',
  61:'Light rain',63:'Moderate rain',65:'Heavy rain',66:'Light freezing rain',67:'Heavy freezing rain',
  71:'Light snow',73:'Moderate snow',75:'Heavy snow',77:'Snow grains',80:'Light rain showers',
  81:'Moderate rain showers',82:'Violent rain showers',85:'Light snow showers',86:'Heavy snow showers',
  95:'Thunderstorm',96:'Thunderstorm with light hail',99:'Thunderstorm with heavy hail'
};
const condition=(code:number|null|undefined)=>code==null?undefined:conditions[code];
const freshness=15*60_000;
const staleLimit=6*60*60_000;

export class WeatherService {
  private readonly cache=new Map<string,{data?:WeatherData;retryAt:number}>();
  private readonly running=new Map<string,{work:Promise<void>;stop:AbortController;readers:number}>();

  constructor(private readonly send:Transport=httpsTransport(new EndpointPolicy()),private readonly now=Date.now){}

  prune(){
    const now=this.now();
    for(const [key,entry] of this.cache){
      if(entry.data?now-entry.data.fetchedAt>=staleLimit:now>=entry.retryAt)this.cache.delete(key);
    }
  }

  async context(preference:Preference|undefined,signal:AbortSignal){
    if(!preference?.enabled||!preference.location)return;
    signal.throwIfAborted();
    const input=preference.location;
    const location='city' in input?input:{
      latitude:Number(input.latitude.toFixed(2)),longitude:Number(input.longitude.toFixed(2))
    };
    const key='city' in location?'city:'+location.city.toLowerCase():JSON.stringify(location);
    let entry=this.cache.get(key);
    if(!entry||entry.retryAt<=this.now()){
      let request=this.running.get(key);
      if(!request){
        if(this.running.size>=32)return;
        const stop=new AbortController();
        const work=this.load(location,AbortSignal.any([stop.signal,AbortSignal.timeout(3200)])).catch(()=>undefined).then(data=>{
          if(stop.signal.aborted)return;
          if(this.cache.size>=128)this.cache.delete(this.cache.keys().next().value!);
          this.cache.set(key,{data:data??entry?.data,retryAt:this.now()+(data?freshness:60_000)});
        }).finally(()=>{if(!stop.signal.aborted)this.running.delete(key)});
        request={work,stop,readers:0};
        this.running.set(key,request);
      }
      const shared=request;
      shared.readers++;
      const cancel=()=>{
        if(--shared.readers===0&&this.running.get(key)===shared){
          this.running.delete(key);
          shared.stop.abort();
        }
      };
      signal.addEventListener('abort',cancel,{once:true});
      try{await abortable(shared.work,signal);}
      finally{signal.removeEventListener('abort',cancel);}
      entry=this.cache.get(key);
    }
    if(!entry?.data)return;
    const age=this.now()-entry.data.fetchedAt;
    if(age>=staleLimit)return;
    const {fetchedAt,...weather}=entry.data;
    return {...weather,retrievedAt:new Date(fetchedAt).toISOString(),status:age>=freshness?'stale':'fresh'};
  }

  private async json(url:URL,signal:AbortSignal){
    signal.throwIfAborted();
    const response=await abortable(this.send(url,{method:'GET',headers:{Accept:'application/json'},signal}),signal);
    if(!response.ok){
      void response.body?.cancel().catch(()=>{});
      throw Error('Weather provider unavailable');
    }
    return JSON.parse((await readBody(response,64*1024,signal)).toString());
  }

  private async load(location:z.infer<typeof locationSchema>,signal:AbortSignal){
    let coordinates:{latitude:number;longitude:number};
    let label='User’s authorized device location';
    if('city' in location){
      const url=new URL('https://geocoding-api.open-meteo.com/v1/search');
      url.search=new URLSearchParams({name:location.city,count:'1',language:'en'}).toString();
      const match=locations.parse(await this.json(url,signal)).results?.[0];
      if(!match)return;
      coordinates=match;
      label=[...new Set([match.name,match.admin1,match.country].filter(Boolean))].join(', ');
    }else coordinates=location;
    const url=new URL('https://api.open-meteo.com/v1/forecast');
    url.search=new URLSearchParams({
      latitude:coordinates.latitude.toFixed(2),longitude:coordinates.longitude.toFixed(2),timezone:'auto',
      temperature_unit:'celsius',wind_speed_unit:'kmh',forecast_days:'2',
      current:'temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code',
      hourly:'temperature_2m,precipitation_probability,weather_code',daily:'temperature_2m_max,temperature_2m_min'
    }).toString();
    const data=forecast.parse(await this.json(url,signal));
    const current=data.current;
    if(current.temperature_2m==null&&current.weather_code==null)return;
    const hour=data.hourly?.time.findIndex(time=>time===current.time.slice(0,13)+':00')??-1;
    const day=data.daily?.time.indexOf(current.time.slice(0,10))??-1;
    return {
      source:'Open-Meteo',location:label,timeZone:data.timezone,dataTimeLocal:current.time,
      temperatureC:current.temperature_2m,feelsLikeC:current.apparent_temperature,condition:condition(current.weather_code),
      relativeHumidityPercent:current.relative_humidity_2m,windSpeedKmh:current.wind_speed_10m,
      precipitationProbabilityPercent:hour>=0?data.hourly?.precipitation_probability[hour]:undefined,
      highC:day>=0?data.daily?.temperature_2m_max[day]:undefined,lowC:day>=0?data.daily?.temperature_2m_min[day]:undefined,
      nextHours:data.hourly?.time.flatMap((time,index)=>time>current.time?[{
        time,temperatureC:data.hourly?.temperature_2m[index],condition:condition(data.hourly?.weather_code[index]),
        precipitationProbabilityPercent:data.hourly?.precipitation_probability[index]
      }]:[]).slice(0,3),
      fetchedAt:this.now()
    };
  }
}
type WeatherData=NonNullable<Awaited<ReturnType<WeatherService['load']>>>;
