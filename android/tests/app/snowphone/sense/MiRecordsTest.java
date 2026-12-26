package app.snowphone.sense;

import java.time.Instant;
import java.util.*;
import org.json.*;

/** Synthetic records only. No account, device, network or filesystem input. */
public final class MiRecordsTest {
    private static final long NOW=Instant.parse("2026-06-12T01:00:00Z").toEpochMilli();
    private static final long HOUR=3600000L,DAY=24*HOUR,MIDNIGHT=NOW-9*HOUR;
    private static int checks;
    private static void check(boolean condition){
        if(!condition)throw new AssertionError("MiRecords assertion "+(checks+1));
        checks++;
    }
    private static JSONObject obj(Object... entries)throws Exception{
        JSONObject o=new JSONObject();
        for(int i=0;i<entries.length;i+=2)o.put((String)entries[i],entries[i+1]);
        return o;
    }
    private static JSONObject item(long ms,Object value)throws Exception{
        return obj("time",ms/1000,"value",value);
    }
    private static JSONObject at(List<JSONObject> rows,String kind,long at)throws Exception{
        for(JSONObject row:rows)if(kind.equals(row.getString("kind"))&&row.getLong("at")==at)
            return row.getJSONObject("data");
        throw new AssertionError(kind+" missing at "+at);
    }
    private static void insert(Map<String,JSONArray> records,String key,Object value){
        records.computeIfAbsent(key,k->new JSONArray()).put(value);
    }
    private static List<JSONObject> parse(Map<String,JSONArray> records)throws Exception{
        return MiRecords.parse(records,NOW);
    }
    private static void vitals()throws Exception{
        Map<String,JSONArray> records=new HashMap<>();
        long t=NOW-60000;
        insert(records,"heart_rate",item(t,obj("bpm",80,"type",1,"ignored",5).toString()));
        insert(records,"heart_rate",item(t,obj("bpm",80)));
        insert(records,"stress",item(NOW,obj("time",t/1000,"score","33")));
        insert(records,"spo2",item(NOW,obj("time",t,"spo2",98)));
        insert(records,"spo2",item(t-1000,obj("value",97)));
        insert(records,"stress",item(t-2000,obj("value",0)));
        insert(records,"stress",item(t-3000,obj("value","25")));
        insert(records,"unknown",item(t-4000,obj("secret","SYNTHETIC")));
        List<JSONObject> rows=parse(records);
        check(rows.size()==4);
        JSONObject data=at(rows,"body",t);
        check(data.length()==3&&data.getInt("heartRate")==80);
        check(data.getInt("stress")==33&&data.getInt("spo2")==98);
        check(at(rows,"body",t-1000).getInt("spo2")==97);
        check(at(rows,"body",t-2000).getInt("stress")==0);
        check(at(rows,"body",t-3000).getInt("stress")==25);
        check(!rows.toString().contains("SYNTHETIC"));
        check(rows.toString().equals(MiRecords.parse(records,NOW+10000).toString()));
    }
    private static void activity()throws Exception{
        Map<String,JSONArray> records=new HashMap<>();
        long update=NOW-120000;
        insert(records,"steps",item(MIDNIGHT,obj("steps",2)).put("update_time",update/1000).put("watermark",1));
        insert(records,"steps",item(MIDNIGHT,obj("steps",3456,"distance",2500.5,"floors",15))
            .put("update_time",update/1000).put("watermark",2));
        insert(records,"steps",item(MIDNIGHT,obj("steps",100)).put("update_time",update/1000-1).put("watermark",99));
        insert(records,"calories",item(MIDNIGHT,obj("calories",216.5)).put("update_time",update));
        insert(records,"calories",item(MIDNIGHT-1000,obj("calories",900)).put("update_time",NOW/1000));
        List<JSONObject> rows=parse(records);
        check(rows.size()==1);
        JSONObject data=at(rows,"activity",update);
        check(data.getInt("steps")==3456&&data.getDouble("distanceMeters")==2500.5);
        check(data.getDouble("calories")==216.5&&data.length()==3);
        check(rows.toString().equals(MiRecords.parse(records,NOW+120000).toString()));
        insert(records,"steps",item(MIDNIGHT,obj("steps",12)).put("update_time",update/1000).put("watermark",2));
        check(!at(parse(records),"activity",update).has("steps"));
        records.clear();
        insert(records,"steps",item(MIDNIGHT,obj("steps",25,"distance",3)));
        check(at(parse(records),"activity",NOW).getInt("steps")==25);
        check(MiRecords.parse(records,MIDNIGHT+DAY).isEmpty());
        records.clear();
        insert(records,"steps",item(MIDNIGHT,obj("steps",45.2,"distance",-1)));
        insert(records,"calories",item(MIDNIGHT,obj("calories",12)).put("update_time",NOW/1000+1));
        check(parse(records).isEmpty());
    }
    private static void sleep()throws Exception{
        Map<String,JSONArray> records=new HashMap<>();
        long start=NOW-10*HOUR,end=NOW-2*HOUR;
        JSONObject main=obj("bedtime",start/1000,"wake_up_time",end/1000,"duration",450,"sleep_awake_duration",30);
        JSONObject nap=obj("bedtime",(NOW-HOUR)/1000,"wake_up_time",(NOW-HOUR/2)/1000,"duration",26,"is_nap",true);
        JSONObject daily=obj("total_duration",476,"segment_details",new JSONArray().put(nap).put(main),"sleep_score",87);
        insert(records,"sleep_daily",item(MIDNIGHT,daily));
        insert(records,"sleep_raw",item(end,obj("device_bedtime",start/1000,"avg_hrv",54.7,"min_hrv",7).toString()));
        insert(records,"sleep_raw",item(end,obj("bedtime",(start-DAY)/1000,"avg_hrv",99)));
        List<JSONObject> rows=parse(records);
        check(rows.size()==3);
        JSONObject data=at(rows,"sleep",end);
        check(data.getInt("sleepMinutes")==450&&!data.has("sleepScore"));
        check(data.getLong("sleepStart")==start&&data.getLong("sleepEnd")==end);
        check(at(rows,"body",end).getDouble("hrv")==54.7);
        check(at(rows,"sleep",NOW-HOUR/2).getInt("napMinutes")==26);
        daily.put("total_duration",499);
        check(parse(records).isEmpty());
        daily.put("segment_details",new JSONArray().put(main)).put("total_duration",450);
        check(at(parse(records),"sleep",end).getInt("sleepScore")==87);
        main.put("bedtime",(NOW-DAY-10000)/1000);
        rows=parse(records);
        check(rows.size()==1&&!at(rows,"sleep",end).has("sleepStart"));
        main.put("wake_up_time",(NOW+1000)/1000);
        check(parse(records).isEmpty());
    }
    private static void workouts()throws Exception{
        Map<String,JSONArray> records=new HashMap<>();
        long start=NOW-HOUR;
        insert(records,"sport",item(start,obj("duration",1800,"steps",888,"distance",1400,
                "calories",77,"sport_type",9)).put("category","outdoor_run"));
        insert(records,"sport",item(start,obj("start_time",start/1000,"end_time",NOW/1000,
                "sport_type",3)));
        insert(records,"sport",item(start,obj("duration",300)).put("key","<skip>"));
        insert(records,"sport",item(start,obj("duration",900000)));
        insert(records,"sport",item(start,obj("end_time",start/1000-1)));
        List<JSONObject> rows=parse(records);
        check(rows.size()==3);
        JSONObject run=at(rows,"activity",start+1800000);
        check(run.length()==2&&run.getInt("workoutMinutes")==30&&run.getString("workout").equals("outdoor_run"));
        check(at(rows,"activity",NOW).getInt("workoutMinutes")==60);
        check(at(rows,"activity",NOW).getString("workout").equals("3"));
        check(!at(rows,"activity",start+300000).has("workout"));
    }
    private static void invalid()throws Exception{
        Map<String,JSONArray> records=new HashMap<>();
        check(MiRecords.parse(null,NOW).isEmpty());
        check(parse(records).isEmpty());
        insert(records,"heart_rate",item(NOW-DAY,obj("bpm",70)));
        insert(records,"heart_rate",item(NOW+1000,obj("bpm",70)));
        insert(records,"heart_rate",item(NOW,obj("bpm",-1)));
        insert(records,"heart_rate",item(NOW,obj("bpm",301)));
        insert(records,"heart_rate",item(NOW,obj("bpm","NaN")));
        insert(records,"heart_rate",item(NOW,"{\"bpm\":80}tail"));
        insert(records,"heart_rate",item(NOW,"{\"bpm\":80,\"deep\":"+new String(new char[5000]).replace('\0','[')));
        insert(records,"heart_rate",item(NOW,"{"));
        insert(records,"stress",JSONObject.NULL);
        insert(records,"stress",item(NOW,obj("time","not a number","stress",8)));
        insert(records,"spo2",item(NOW,obj("spo2",101)));
        insert(records,"sport","unexpected");
        insert(records,"steps",new JSONArray());
        insert(records,"sleep_daily",item(MIDNIGHT,obj("segment_details",new JSONArray().put("bad"))));
        check(parse(records).isEmpty());
        insert(records,"heart_rate",item(NOW-DAY+1000,obj("bpm",73)));
        check(parse(records).size()==1);
    }
    private static void coverage()throws Exception{
        Map<String,JSONArray> records=new HashMap<>();
        for(int i=140;i>=0;i--)
            insert(records,"heart_rate",item(NOW-i*1000,obj("bpm",70)));
        insert(records,"stress",item(NOW-HOUR,obj("stress",25)));
        insert(records,"spo2",item(NOW-2*HOUR,obj("spo2",96)));
        insert(records,"sport",item(NOW-3*HOUR,obj("duration",360)));
        insert(records,"steps",item(MIDNIGHT,obj("steps",100)).put("update_time",MIDNIGHT/1000+600));
        JSONObject nap=obj("bedtime",(NOW-5*HOUR)/1000,"wake_up_time",(NOW-4*HOUR)/1000,
            "duration",41,"is_nap",1);
        insert(records,"sleep_daily",item(MIDNIGHT,obj("segment_details",new JSONArray().put(nap))));
        List<JSONObject> rows=parse(records);
        check(rows.size()==60);
        check(rows.get(0).getLong("at")==NOW);
        check(at(rows,"sleep",NOW-4*HOUR).getInt("napMinutes")==41);
        check(at(rows,"activity",MIDNIGHT+600000).getInt("steps")==100);
        check(at(rows,"activity",NOW-3*HOUR+360000).getInt("workoutMinutes")==6);
        check(at(rows,"body",NOW-HOUR).getInt("stress")==25);
        check(at(rows,"body",NOW-2*HOUR).getInt("spo2")==96);
        long previous=NOW;
        for(JSONObject row:rows){
            if(!"xiaomi".equals(row.getString("source"))||row.length()!=4||row.getLong("at")>previous||
                row.getJSONObject("data").length()==0)throw new AssertionError("invalid row");
            previous=row.getLong("at");
        }
    }
    private static void zeroFallback()throws Exception{
        Map<String,JSONArray> records=new HashMap<>();
        insert(records,"spo2",item(NOW,obj("spo2",0,"value",98)));
        insert(records,"spo2",item(NOW-1000,obj("spo2",0)));
        insert(records,"spo2",item(NOW-2000,obj("value",0)));
        insert(records,"spo2",item(NOW-3000,obj("time",0,"spo2",97)));
        insert(records,"stress",item(NOW,obj("stress",0,"score",44)));
        insert(records,"stress",item(NOW-1000,obj("stress",0,"score",0,"value",32,"time",0)));
        insert(records,"stress",item(NOW-2000,obj("stress",0)));
        insert(records,"stress",item(NOW-3000,obj("value",0)));
        List<JSONObject> rows=parse(records);
        check(at(rows,"body",NOW).getInt("spo2")==98);
        check(at(rows,"body",NOW).getInt("stress")==44);
        check(at(rows,"body",NOW-1000).getInt("stress")==32);
        check(!at(rows,"body",NOW-1000).has("spo2"));
        check(at(rows,"body",NOW-3000).getInt("spo2")==97);
        check(at(rows,"body",NOW-3000).getInt("stress")==0);
        check(rows.size()==3);
    }
    private static void cumulativeSnapshots()throws Exception{
        Map<String,JSONArray> records=new HashMap<>();
        JSONObject data=obj("steps",150,"distance",100);
        insert(records,"steps",item(MIDNIGHT,data));
        insert(records,"calories",item(MIDNIGHT,obj("calories",9)).put("update_time",0));
        JSONObject first=at(parse(records),"activity",NOW);
        check(first.getInt("steps")==150&&first.getInt("calories")==9);
        data.put("steps",180);
        JSONObject second=at(MiRecords.parse(records,NOW+60000),"activity",NOW+60000);
        check(second.getInt("steps")==180);
    }
    private static void overnightDetail()throws Exception{
        Map<String,JSONArray> records=new HashMap<>();
        long wake=NOW-HOUR;
        JSONObject raw=obj("is_nap",JSONObject.NULL,"bed_timestamp",(wake-9*HOUR)/1000,
                "out_bed_timestamp",wake/1000,"duration",540,"awake_duration",35);
        insert(records,"sleep_raw",item(wake,raw));
        check(at(parse(records),"sleep",wake).getInt("sleepMinutes")==505);
        raw.put("is_nap",true);
        check(parse(records).isEmpty());
        raw.remove("is_nap");
        raw.put("awake_duration",541);
        check(parse(records).isEmpty());
        raw.put("awake_duration",10).put("duration",45).put("bed_timestamp",(wake-2700000)/1000);
        check(parse(records).isEmpty());
    }
    private static void overnightStages()throws Exception{
        Map<String,JSONArray> records=new HashMap<>();
        long wake=NOW-HOUR;
        JSONObject raw=obj("bed_timestamp",(wake-9*HOUR)/1000,"out_bed_timestamp",wake/1000,
                "duration",540,"awake_duration",35,"sleep_deep_duration",100,
                "sleep_light_duration",350,"sleep_rem_duration",90);
        insert(records,"sleep_raw",item(wake,raw));
        check(parse(records).isEmpty());
        raw.put("sleep_light_duration",315);
        check(at(parse(records),"sleep",wake).getInt("sleepMinutes")==505);
        raw.put("duration",505);
        check(at(parse(records),"sleep",wake).getInt("sleepMinutes")==505);
    }
    private static void staleSummary()throws Exception{
        Map<String,JSONArray> records=new HashMap<>();
        long end=NOW-HOUR,start=end-8*HOUR;
        insert(records,"steps",item(MIDNIGHT-DAY,obj("steps",998)));
        JSONObject old=obj("bedtime",(start-DAY)/1000,"wake_up_time",(end-DAY)/1000,"duration",400);
        insert(records,"sleep_daily",item(MIDNIGHT-DAY,obj("segment_details",new JSONArray().put(old))));
        Map<String,String> notes=new HashMap<>();
        check(MiRecords.parse(records,NOW,notes).isEmpty());
        check("昨日记录".equals(notes.get("steps"))&&"醒来已超24小时".equals(notes.get("sleep_daily")));
        JSONObject fresh=obj("device_bedtime",start/1000,"device_wake_up_time",end/1000,
                "is_nap",false,"sleep_deep_duration",100,"sleep_light_duration",240,"sleep_rem_duration",60);
        insert(records,"sleep_raw",item(end,fresh));
        check(at(parse(records),"sleep",end).getInt("sleepMinutes")==400);
        fresh.put("is_nap",true);
        check(parse(records).isEmpty());
        fresh.remove("is_nap");
        check(parse(records).isEmpty());
        fresh.put("is_nap",false).put("sleep_light_duration",800);
        check(parse(records).isEmpty());
        fresh.put("sleep_light_duration",240).put("device_wake_up_time",(NOW+HOUR)/1000);
        check(parse(records).isEmpty());
        fresh.put("device_wake_up_time",end/1000);
        insert(records,"sleep_raw",item(end,fresh));
        check(parse(records).isEmpty());
    }
    private static void splitSleep()throws Exception{
        Map<String,JSONArray> records=new HashMap<>();
        long start=NOW-10*HOUR,end=NOW-HOUR;
        JSONObject early=obj("bedtime",start/1000,"wake_up_time",(start+4*HOUR)/1000,"duration",240);
        JSONObject late=obj("bedtime",(end-4*HOUR)/1000,"wake_up_time",end/1000,"duration",240);
        JSONObject nap=obj("bedtime",(NOW-HOUR/2)/1000,"wake_up_time",NOW/1000,"duration",30,"is_nap",true);
        JSONObject daily=obj("total_duration",510,"segment_details",new JSONArray().put(late).put(nap).put(early));
        insert(records,"sleep_daily",item(MIDNIGHT,daily));
        insert(records,"sleep_raw",item(end,obj("bedtime",(end-4*HOUR)/1000,"avg_hrv",52)));
        List<JSONObject> rows=parse(records);
        JSONObject sleep=at(rows,"sleep",end);
        check(sleep.getInt("sleepMinutes")==480);
        check(sleep.getLong("sleepStart")==start&&sleep.getLong("sleepEnd")==end);
        check(at(rows,"sleep",NOW).getLong("napMinutes")==30);
        check(at(rows,"body",end).getInt("hrv")==52);
        check(rows.size()==3);
        late.put("bedtime",(start+3*HOUR)/1000);
        List<JSONObject> overlapping=parse(records);
        check(overlapping.size()==1&&at(overlapping,"sleep",NOW).has("napMinutes"));
    }
    private static void preserveSessions()throws Exception{
        Map<String,JSONArray> records=new HashMap<>();
        for(int i=0;i<120;i++)insert(records,"heart_rate",item(NOW-i*1000,obj("bpm",72)));
        for(int offset=1;offset<=3;offset++){
            insert(records,"sport",item(NOW-offset*HOUR,obj("duration",300)).put("key","walk"));
        }
        JSONArray naps=new JSONArray();
        for(int i=5;i<=6;i++)naps.put(obj("bedtime",(NOW-i*HOUR)/1000,
                "wake_up_time",(NOW-i*HOUR+600000)/1000,"is_nap",true,"duration",10));
        insert(records,"sleep_daily",item(MIDNIGHT,obj("total_duration",20,"segment_details",naps)));
        List<JSONObject> rows=parse(records);
        check(rows.size()==60);
        check(at(rows,"activity",NOW-3*HOUR+300000).has("workout"));
        check(at(rows,"activity",NOW-2*HOUR+300000).has("workout"));
        check(at(rows,"sleep",NOW-6*HOUR+600000).has("napMinutes"));
        check(at(rows,"body",NOW).getInt("heartRate")==72);
    }
    public static void main(String[] args)throws Exception{
        overnightStages();
        overnightDetail();staleSummary();zeroFallback();cumulativeSnapshots();splitSleep();preserveSessions();
        vitals();activity();sleep();workouts();invalid();coverage();
        System.out.println("MiRecordsTest: "+checks+" synthetic checks passed, "+TimeZone.getDefault().getID());
    }
}
