package app.snowphone.sense;

import java.util.*;
import org.json.*;

/**
 * Local conversion only. Field conventions:
 * This-weiyuqing/mi-fitness-health@640a563, src/mi_fitness_mcp/adapters/mi_fitness_cloud.py
 * Inary99-Warmie/body-sense-bridge@7db3173572a22d23e39a9d9fa7da50380587d13f, termux/poll.py
 */
final class MiRecords {
    private static final long DAY=86_400_000L;
    private static final int LIMIT=60;
    private final long now;
    private final Map<String,JSONObject> samples=new LinkedHashMap<>();

    private MiRecords(long now){this.now=now;}

    static List<JSONObject> parse(Map<String,JSONArray> records,long now) throws JSONException {
        if(records==null||records.isEmpty())return Collections.emptyList();
        MiRecords result=new MiRecords(now);
        result.metrics(records.get("heart_rate"),"heartRate",1,300,"bpm");
        result.metrics(records.get("spo2"),"spo2",1,100,"spo2","value");
        result.metrics(records.get("stress"),"stress",0,100,"stress","score","value");
        result.activity(records.get("steps"),false);
        result.activity(records.get("calories"),true);
        result.sleep(records.get("sleep_daily"),records.get("sleep_raw"));
        result.sports(records.get("sport"));
        return result.select();
    }

    private boolean recent(long time){return time>0&&time>now-DAY&&time<=now;}
    private static long chinaDay(long ms){return (ms+8L*3_600_000L)/DAY;}

    // Some values are JSON strings. Check nesting before using Android's recursive tokenizer.
    private static JSONObject value(JSONObject item){
        Object raw=item.opt("value");
        if(raw instanceof JSONObject)return (JSONObject)raw;
        if(!(raw instanceof String))return null;
        String text=(String)raw;
        if(text.length()>524288)return null;
        int depth=0;
        boolean quoted=false;
        for(int i=0;i<text.length();i++){
            char ch=text.charAt(i);
            if(quoted&&ch=='\\'){i++;continue;}
            if(ch=='"')quoted=!quoted;
            if(quoted)continue;
            if(ch=='{'||ch=='[')depth++;
            if(ch=='}'||ch==']')depth--;
            if(depth<0||depth>32||ch=='/'||ch=='#'||ch=='\''||ch==0)return null;
        }
        if(quoted||depth!=0)return null;
        try{
            JSONTokener decoder=new JSONTokener(text);
            Object data=decoder.nextValue();
            return data instanceof JSONObject&&decoder.nextClean()==0?(JSONObject)data:null;
        }catch(JSONException|NumberFormatException e){return null;}
    }
    private static Object first(JSONObject data,String... fields){
        for(String field:fields)if(!data.isNull(field))return data.opt(field);
        return null;
    }
    private static Number number(Object raw,int min,long max){
        if(raw instanceof String&&((String)raw).matches("[0-9]{1,16}(?:\\.[0-9]{1,12})?"))
            raw=Double.valueOf((String)raw);
        if(!(raw instanceof Number))return null;
        Number n=(Number)raw;
        return n.doubleValue()>=min&&n.doubleValue()<=max?n:null;
    }
    private static long whole(Object raw,long max){
        Number n=number(raw,0,max);
        return n!=null&&n.doubleValue()==n.longValue()?n.longValue():-1;
    }
    private static long epoch(Object raw){
        long value=whole(raw,9_999_999_999_999L);
        if(value>=1_000_000_000_000L)return value;
        return value>=1_000_000_000L&&value<=9_999_999_999L?value*1000L:0;
    }

    private void add(String kind,long at,JSONObject fields) throws JSONException {
        if(!recent(at)||fields.length()==0)return;
        String key=kind+":"+at;
        JSONObject row=samples.get(key);
        if(row==null){
            samples.put(key,new JSONObject().put("source","xiaomi").put("kind",kind)
                .put("at",at).put("data",fields));
        }else{
            for(Iterator<?> it=fields.keys();it.hasNext();){
                String name=(String)it.next();
                row.getJSONObject("data").put(name,fields.get(name));
            }
        }
    }
    // Upstream uses "primary or fallback". The final stress value may legitimately be zero.
    private static boolean emptyMetric(Object value){
        return value==null||value==JSONObject.NULL||Boolean.FALSE.equals(value)||
            "".equals(value)||whole(value,0)==0;
    }
    private void metrics(JSONArray items,String name,int min,int max,String... fields) throws JSONException {
        if(items==null)return;
        for(int i=0;i<items.length();i++){
            JSONObject item=items.optJSONObject(i);
            if(item==null)continue;
            JSONObject data=value(item);
            if(data==null)continue;
            Object measured=data.opt("time");
            long at=epoch("heartRate".equals(name)||emptyMetric(measured)?item.opt("time"):measured);
            Object raw=null;
            for(String field:fields){
                raw=data.opt(field);
                if(!emptyMetric(raw))break;
            }
            Number reading=number(raw,min,max);
            if(reading!=null)add("body",at,new JSONObject().put(name,reading));
        }
    }

    private static final class Report {
        final long at,rank,watermark;
        final JSONObject data;
        boolean ambiguous;
        Report(long at,long rank,long watermark,JSONObject data){
            this.at=at;this.rank=rank;this.watermark=watermark;this.data=data;
        }
    }
    // Use the most recently updated fused report, never sum overlapping sensor records.
    private Collection<Report> reports(JSONArray items,boolean todayOnly){
        Map<Long,Report> byDay=new TreeMap<>();
        if(items==null)return byDay.values();
        for(int i=0;i<items.length();i++){
            JSONObject item=items.optJSONObject(i);
            if(item==null)continue;
            long start=epoch(item.opt("time")),day=chinaDay(start);
            if(start<=0||start>now||day<chinaDay(now)-(todayOnly?0:1))continue;
            long updated=item.isNull("update_time")?0:epoch(item.opt("update_time"));
            if(updated>now||updated>0&&updated<start)continue;
            if(updated==0&&!item.isNull("update_time")&&whole(item.opt("update_time"),0)!=0)continue;
            long watermark=whole(item.opt("watermark"),Long.MAX_VALUE);
            JSONObject data=value(item);
            if(data==null)continue;
            Report old=byDay.get(day);
            if(old==null||updated>old.rank||updated==old.rank&&watermark>old.watermark)
                byDay.put(day,new Report(updated>0?updated:now,updated,watermark,data));
            else if(updated==old.rank&&watermark==old.watermark&&!Objects.equals(old.data.toString(),data.toString()))
                old.ambiguous=true;
        }
        return byDay.values();
    }
    private void activity(JSONArray items,boolean calories) throws JSONException {
        for(Report report:reports(items,true)){
            if(report.ambiguous)continue;
            JSONObject data=report.data,fields=new JSONObject();
            if(calories)fields.put("calories",number(data.opt("calories"),0,100000));
            else{
                long steps=whole(data.opt("steps"),200000);
                if(steps>=0)fields.put("steps",steps);
                fields.put("distanceMeters",number(data.opt("distance"),0,1000000));
            }
            // A daily activity row without update_time has only a date. Timestamp that cumulative snapshot at sync.
            add("activity",report.at,fields);
        }
    }

    private void sleep(JSONArray daily,JSONArray raw) throws JSONException {
        Map<Long,Number> hrv=new HashMap<>();
        if(raw!=null)for(int i=0;i<raw.length();i++){
            JSONObject item=raw.optJSONObject(i);
            if(item==null)continue;
            JSONObject data=value(item);
            if(data==null)continue;
            long start=epoch(first(data,"bedtime","device_bedtime"));
            Number avg=number(data.opt("avg_hrv"),0,2000);
            if(start>0&&avg!=null)hrv.put(start,avg);
        }
        for(Report report:reports(daily,false)){
            if(report.ambiguous)continue;
            JSONArray parts=report.data.optJSONArray("segment_details");
            if(parts==null||parts.length()==0||parts.length()>1440)continue;
            long total=0;
            for(int i=0;i<parts.length();i++){
                JSONObject part=parts.optJSONObject(i);
                long minutes=part==null?-1:whole(part.opt("duration"),1440);
                if(minutes<0){total=-1;break;}
                total+=minutes;
            }
            if(total<0||total>1440||(!report.data.isNull("total_duration")&&
                total!=whole(report.data.opt("total_duration"),1440)))continue;
            List<JSONObject> main=new ArrayList<>();
            boolean valid=true;
            for(int i=0;i<parts.length();i++){
                JSONObject part=parts.getJSONObject(i);
                long start=epoch(part.opt("bedtime")),end=epoch(part.opt("wake_up_time"));
                long minutes=whole(part.opt("duration"),1440);
                Object flag=part.opt("is_nap");
                boolean nap=Boolean.TRUE.equals(flag)||whole(flag,1)==1;
                if(!recent(end)||start<=0||start>=end||end-start>DAY||minutes==0||
                    minutes*60_000>end-start+60_000){
                    if(!nap)valid=false;
                    continue;
                }
                if(nap)add("sleep",end,new JSONObject().put("napMinutes",minutes));
                else if(part.isNull("is_nap")||Boolean.FALSE.equals(flag)||whole(flag,1)==0)main.add(part);
                else valid=false;
            }
            if(valid&&!main.isEmpty())mainSleep(main,report.data,hrv,parts.length()==1);
        }
    }
    // A single report can split the same night across several segments. Count only actual sleep.
    private void mainSleep(List<JSONObject> main,JSONObject report,Map<Long,Number> hrv,boolean scored) throws JSONException {
        main.sort(Comparator.comparingLong(p->epoch(p.opt("bedtime"))));
        long first=epoch(main.get(0).opt("bedtime")),last=0,minutes=0;
        for(JSONObject part:main){
            if(epoch(part.opt("bedtime"))<last)return; // overlapping segments cannot be added safely
            last=epoch(part.opt("wake_up_time"));
            minutes+=whole(part.opt("duration"),1440);
        }
        if(last-first>DAY)return;
        JSONObject fields=new JSONObject().put("sleepMinutes",minutes).put("sleepEnd",last);
        if(recent(first))fields.put("sleepStart",first);
        if(scored)fields.put("sleepScore",number(report.opt("sleep_score"),0,100));
        add("sleep",last,fields);
        // Per-segment HRV must keep its own measured end time.
        for(JSONObject part:main){
            Number average=hrv.get(epoch(part.opt("bedtime")));
            if(average!=null)add("body",epoch(part.opt("wake_up_time")),new JSONObject().put("hrv",average));
        }
    }
    private void sports(JSONArray items) throws JSONException {
        if(items==null)return;
        for(int i=0;i<items.length();i++){
            JSONObject item=items.optJSONObject(i);
            if(item==null)continue;
            JSONObject data=value(item);
            if(data==null)continue;
            long start=epoch(data.isNull("start_time")?item.opt("time"):data.opt("start_time"));
            long seconds=whole(data.opt("duration"),86400);
            long end=data.isNull("end_time")&&seconds>0?start+seconds*1000:epoch(data.opt("end_time"));
            if(start<=0||!recent(end)||end<=start||end-start>DAY)continue;
            if(seconds<0&&!data.isNull("duration"))continue;
            if(seconds<=0)seconds=(end-start)/1000;
            if(seconds*1000>end-start+60_000)continue;
            JSONObject fields=new JSONObject().put("workoutMinutes",seconds/60);
            Object type=first(item,"category","key");
            if(type==null)type=data.opt("sport_type");
            String name=type instanceof String?((String)type).trim():
                (whole(type,1_000_000)>=0?String.valueOf(whole(type,1_000_000)):"");
            if(name.length()<=80&&name.matches("[\\p{L}\\p{N} _-]+"))fields.put("workout",name);
            add("activity",end,fields);
        }
    }
    private List<JSONObject> select() throws JSONException {
        List<JSONObject> rows=new ArrayList<>(samples.values());
        rows.sort((a,b)->Long.compare(b.optLong("at"),a.optLong("at")));
        if(rows.size()<=LIMIT)return rows;
        // Reserve the newest reading per field, then fill from newest to oldest.
        Set<String> seen=new HashSet<>();
        Set<JSONObject> keep=new LinkedHashSet<>();
        for(JSONObject row:rows){
            Iterator<?> names=row.getJSONObject("data").keys();
            while(names.hasNext())if(seen.add((String)names.next()))keep.add(row);
        }
        // Preserve completed sessions before high-frequency readings, even when an older
        // workout or nap has the same fields as a more recent session.
        for(JSONObject row:rows){
            if(keep.size()>=LIMIT)break;
            if(!"body".equals(row.optString("kind"))||row.getJSONObject("data").has("hrv"))keep.add(row);
        }
        for(JSONObject row:rows){
            if(keep.size()>=LIMIT)break;
            keep.add(row);
        }
        rows.retainAll(keep);
        return rows;
    }
}
