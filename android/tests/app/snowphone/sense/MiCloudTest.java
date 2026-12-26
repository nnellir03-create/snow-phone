package app.snowphone.sense;

import java.io.IOException;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;
import static app.snowphone.sense.MiCloud.Problem.*;
import app.snowphone.sense.MiHttp.Response;

/** In-memory peer only. No sockets, files, accounts or device state. */
public final class MiCloudTest {
    private static final long NOW=Instant.parse("2026-06-12T01:00:00Z").toEpochMilli();
    private static final long HOUR=3600000L, MIDNIGHT=NOW-9*HOUR;
    private static final String BROWSER="https://account.xiaomi.com/longPolling/login?mock=2";
    private static final String POLL="https://lp.account.xiaomi.com/longPolling/login?mock=1";
    private static final String STS="https://sts-hlth.io.mi.com/healthapp/sts?mock=1";
    private static final String OUTSIDE="https://unrelated.invalid/healthapp/sts";
    private static final String UID="00000000000000000000";
    private static final String PASS=UUID.randomUUID().toString(), SESSION=UUID.randomUUID().toString();
    private static final byte[] TEST_BYTES=new byte[32];

    private static void check(boolean ok,String message){
        if(!ok)throw new AssertionError(message);
    }
    private interface Action { void run() throws Exception; }
    private static void expect(MiCloud.Problem reason,Action action)throws Exception{
        try{action.run();}
        catch(MiCloud.Failure failure){
            check(failure.reason==reason,"Expected "+reason+", got "+failure.reason);
            return;
        }
        throw new AssertionError("Missing failure "+reason);
    }
    private static JSONObject obj(Object... fields)throws JSONException{
        JSONObject value=new JSONObject();
        for(int i=0;i<fields.length;i+=2)value.put((String)fields[i],fields[i+1]);
        return value;
    }
    private static JSONObject owner()throws JSONException{
        return obj("userId",UID,"passToken",PASS);
    }
    private static Response response(int status,String body){
        return new Response(status,body,null,Collections.emptyMap());
    }
    private static Response ticket(String browser,String poll,int seconds)throws JSONException{
        return response(200,"&&&START&&&"+obj("loginUrl",browser,"lp",poll,"timeout",seconds));
    }
    private static Response approval(String url)throws JSONException{
        return response(200,obj("userId",UID,"location",url,"ssecurity",
                Base64.getEncoder().encodeToString(TEST_BYTES)).toString());
    }
    private static JSONObject sample(long at,JSONObject value)throws JSONException{
        return obj("time",at/1000,"userId",UID,"device_id","unshared",
                "value",value.put("serial","unshared").put("account",UID));
    }
    private static JSONObject page(String cursor,JSONObject... rows)throws JSONException{
        JSONArray array=new JSONArray();
        for(JSONObject row:rows)array.put(row);
        return obj("code",0,"result",obj("data_list",array,"has_more",cursor!=null,"next_key",cursor));
    }
    private interface Health {
        JSONObject answer(String category,JSONObject payload)throws Exception;
    }

    private static final class Peer extends MiHttp {
        final MiCloud client=new MiCloud(this);
        Response start=ticket(BROWSER,POLL,120);
        String expectedPoll=POLL;
        Response polling=response(200,owner().put("code",0).put("extra","unshared").toString());
        Response sign=approval(STS);
        Response service;
        int calls,posts;
        Health health=(category,args)->category.equals("sport")
                ?obj("code",0,"result",obj("sport_records",new JSONArray())):page(null);

        Peer()throws JSONException{
            Map<String,String> cookies=new HashMap<>();
            cookies.put("serviceToken",SESSION);
            cookies.put("passToken","unshared");
            cookies.put("invalid","invalid;cookie");
            service=new Response(200,"",null,cookies);
        }
        boolean allowToday;
        MiCloud connect()throws Exception{
            client.connect(owner().toString());
            return client;
        }
        @Override HttpsURLConnection open(URL url){
            throw new AssertionError("No network in this test");
        }
        @Override Response request(String url,Map<String,String> headers,String form,int timeout,Runnable connected)throws IOException{
            calls++;
            check(allowed(url)&&timeout>0&&timeout<=35000,"Unexpected destination or timeout");
            if(form==null){
                if(url.startsWith("https://account.xiaomi.com/pass/serviceLogin?")){
                    check(headers.equals(Collections.singletonMap("Cookie","userId="+UID+"; passToken="+PASS)),
                            "Unexpected account cookie");
                    return sign;
                }
                check(headers.isEmpty(),"Account session forwarded to another request");
                if(url.startsWith("https://account.xiaomi.com/longPolling/loginUrl?"))return start;
                if(url.equals(expectedPoll)){
                    if(connected!=null)connected.run();
                    return polling;
                }
                if(url.equals(STS))return service;
                throw new AssertionError("Unexpected GET");
            }
            check(url.startsWith("https://hlth.io.mi.com/app/v1/data/"),"Unexpected health path");
            check(headers.equals(Collections.singletonMap("Cookie","serviceToken="+SESSION)),
                    "Unexpected service cookie");
            posts++;
            check(posts<=24,"Exceeded request budget");
            try{
                // Exercise the existing wire codec with an ephemeral request and synthetic response.
                Map<String,String> fields=new HashMap<>();
                for(String pair:form.split("&")){
                    String[] parts=pair.split("=",2);
                    fields.put(parts[0],URLDecoder.decode(parts[1],"UTF-8"));
                }
                byte[] nonce=Base64.getDecoder().decode(fields.get("_nonce"));
                MessageDigest sha=MessageDigest.getInstance("SHA-256");
                sha.update(TEST_BYTES);
                byte[] key=sha.digest(nonce);
                byte[] data=MiCloud.transform(key,Base64.getDecoder().decode(fields.get("data")));
                JSONObject args=new JSONObject(new String(data,StandardCharsets.UTF_8));
                String category=args.optString("key","sport");
                if(category.equals("sleep"))category=args.has("tag")?"sleep_daily":"sleep_raw";
                if(category.equals("steps")&&!args.has("tag"))category="steps_raw";
                boolean daily=Arrays.asList("steps","calories","sleep_daily").contains(category);
                check(args.getLong("end_time")== ((daily||category.equals("steps_raw"))?(MIDNIGHT+Rules.DAY)/1000-1:NOW/1000),
                        "Daily reports require the complete Beijing day. Unexpected end for "+category);
                boolean retry=allowToday&&(category.equals("steps")||category.equals("sleep_daily"))
                        &&args.getLong("start_time")==MIDNIGHT/1000;
                check(retry||args.getLong("start_time")==(category.equals("steps_raw")?MIDNIGHT:(daily?MIDNIGHT:NOW)-Rules.DAY)/1000,"Unexpected query window");
                check(url.endsWith(category.equals("sport")?"/get_sport_records_by_time":
                        daily?"/get_aggregated_fitness_data_by_time":"/get_fitness_data_by_time"),
                        "Wrong category endpoint");
                byte[] body=health.answer(category,args).toString().getBytes(StandardCharsets.UTF_8);
                return response(200,Base64.getEncoder().encodeToString(MiCloud.transform(key,body)));
            }catch(IOException io){throw io;}
            catch(Exception invalid){throw new AssertionError("Invalid mock exchange",invalid);}
        }
    }

    private static void roundTrip()throws Exception{
        Peer peer=new Peer();
        MiCloud.Ticket ticket=peer.client.open();
        check(BROWSER.equals(ticket.browser)&&POLL.equals(ticket.poll),"Unexpected ticket");
        JSONObject saved=new JSONObject(peer.client.poll(ticket));
        check(saved.length()==2&&UID.equals(saved.getString("userId"))&&PASS.equals(saved.getString("passToken")),
                "Unexpected stored fields");
        String rotated=UUID.randomUUID().toString();
        peer.sign=response(200,new JSONObject(peer.sign.body).put("passToken",rotated).toString());
        JSONObject updated=new JSONObject(peer.client.connect(saved.toString()));
        check(updated.length()==2&&rotated.equals(updated.getString("passToken"))&&UID.equals(updated.getString("userId")),
                "Unexpected refreshed fields");
        long t=NOW-60000, start=NOW-10*HOUR, end=NOW-2*HOUR;
        peer.health=(key,args)->{
            switch(key){
                case "heart_rate":
                    if(!args.has("next_key"))return page("second",sample(t,obj("bpm",72)),
                            sample(NOW-Rules.DAY,obj("bpm",100)));
                    check("second".equals(args.getString("next_key")),"Wrong page cursor");
                    return page(null,sample(t-60000,obj("bpm",73)));
                case "steps":return page(null,sample(MIDNIGHT,obj("steps",1234)).put("update_time",t/1000));
                case "calories":return page(null,sample(MIDNIGHT,obj("calories",45)).put("update_time",t/1000));
                case "sleep_daily":
                    JSONObject segment=obj("bedtime",start/1000,"wake_up_time",end/1000,"duration",450);
                    return page(null,sample(MIDNIGHT,obj("total_duration",450,"sleep_score",87,
                            "segment_details",new JSONArray().put(segment))));
                case "sleep_raw":return page(null,sample(end,obj("device_bedtime",start/1000,"avg_hrv",54)));
                case "spo2":return page(null,sample(t,obj("spo2",98)));
                case "stress":return page(null,sample(t,obj("score",30)));
                case "sport":
                    JSONObject run=sample(NOW-HOUR,obj("duration",1800)).put("category","outdoor_run");
                    return obj("code",0,"result",obj("sport_records",new JSONArray().put(run)));
                default:throw new AssertionError("Unexpected metric");
            }
        };
        MiCloud.Batch batch=peer.client.fetch(NOW);
        check(!batch.partial&&batch.rows.size()==6&&peer.posts==9,"Incomplete health batch");
        check(batch.diagnostics.equals("今日步数 · 1 条日报 · 已读取\n主睡眠 · 1 条日报 · 已读取"),"Missing daily diagnostics");
        Map<String,JSONObject> expected=new HashMap<>();
        expected.put("body"+t,obj("heartRate",72,"spo2",98,"stress",30));
        expected.put("body"+(t-60000),obj("heartRate",73));
        expected.put("body"+end,obj("hrv",54));
        expected.put("activity"+t,obj("steps",1234,"calories",45));
        expected.put("activity"+(NOW-HOUR/2),obj("workout","outdoor_run","workoutMinutes",30));
        expected.put("sleep"+end,obj("sleepStart",start,"sleepEnd",end,"sleepMinutes",450,"sleepScore",87));
        for(JSONObject row:batch.rows){
            check(row.length()==4&&"xiaomi".equals(row.getString("source")),"Unapproved sample fields");
            JSONObject data=row.getJSONObject("data");
            JSONObject wanted=expected.remove(row.getString("kind")+row.getLong("at"));
            check(wanted!=null&&wanted.length()==data.length(),"Unapproved data fields or timestamp");
            for(Iterator<?> i=wanted.keys();i.hasNext();){
                String key=(String)i.next();
                Object value=wanted.get(key);
                check(value instanceof Number?data.get(key) instanceof Number&&data.getDouble(key)==wanted.getDouble(key)
                        :value.equals(data.get(key)),"Wrong or missing measurement");
            }
        }
        check(expected.isEmpty(),"Missing samples");
    }

    private static void compatibility()throws Exception{
        // Independently computed with the Node/OpenSSL wire codec and synthetic input.
        byte[] key=new byte[32],nonce=new byte[12];
        Arrays.fill(nonce,(byte)7);
        for(int i=0;i<key.length;i++)key[i]=(byte)i;
        String actual=MiCloud.form("/app/v1/data/get_aggregated_fitness_data_by_time",
                "{\"key\":\"steps\",\"limit\":100}",key,nonce);
        check("data=zUo7iUnRxtks1Z4OGXZPUO2gxUpJlBeDpLZo&rc4_hash__=w1g%2BqEXDzJQa7YsxJAQmEc6s0XNLwkvn9fIlqA%3D%3D&signature=zkxOpg48yL6%2FOxpqitmWHCaHVy0%3D&_nonce=BwcHBwcHBwcHBwcH".equals(actual),"Form encoding mismatch");
        Peer peer=new Peer();
        for(String host:new String[]{"ak.account.xiaomi.com","c3.account.xiaomi.com","sgp.lp.account.xiaomi.com"}){
            String endpoint="https://"+host+"/longPolling/login?mock=1";
            peer.start=ticket(BROWSER,endpoint,120);
            check(endpoint.equals(peer.client.open().poll),"Regional polling host");
            peer.start=ticket(BROWSER,endpoint.replace("/longPolling/login","/unexpected"),120);
            expect(UNSUPPORTED,peer.client::open);
        }
    }

    private static void regionalLogin()throws Exception{
        Peer peer=new Peer();
        for(String prefix:new String[]{"sgp.","c3.","ak.",""}){
            String browser="https://"+prefix+"account.xiaomi.com/longPolling/login?mock=1";
            String poll="https://"+prefix+"lp.account.xiaomi.com/lp/s?mock=2";
            peer.start=ticket(browser,poll,120);
            peer.expectedPoll=poll;
            MiCloud.Ticket t=peer.client.open();
            check(browser.equals(t.browser)&&poll.equals(t.poll),"Regional ticket changed");
            boolean[] connected={false};
            check(peer.client.poll(t,()->connected[0]=true)!=null,"Regional approval not received");
            check(connected[0],"Missing poll connection signal");
        }
        String login="https://sgp.account.xiaomi.com/longPolling/login";
        String poll="https://sgp.lp.account.xiaomi.com/lp/s";
        for(String bad:new String[]{poll,login.replace("https:","http:"),login.replace("sgp.","a.b."),
                login.replace("sgp.","user@sgp."),login.replace(".com",".com.invalid"),login+"#x",
                login.replace(".com",".com:8443"),login.replace("/longPolling/login","/lp/s"),
                login.replace("login","%6cogin"),login.replace("sgp.","sgp.lp."),login+"/other"}){
            peer.start=ticket(bad,poll,120);
            expect(UNSUPPORTED,peer.client::open);
        }
        for(String bad:new String[]{poll.replace(".lp.", "."),poll.replace(".com",".com.invalid"),
                poll.replace("sgp.","a.b."),poll.replace("sgp.","user@sgp."),poll.replace("https:","http:"),
                poll.replace(".com",".com:8443"),poll.replace("/lp/s","/lp/%73"),poll+"/other",poll+"#x"}){
            peer.start=ticket(login,bad,120);
            expect(UNSUPPORTED,peer.client::open);
        }
    }

    private static void boundaries()throws Exception{
        Peer peer=new Peer();
        for(String[] pair:new String[][]{{OUTSIDE,POLL},{BROWSER,OUTSIDE},{BROWSER,BROWSER},{POLL,POLL},{BROWSER,STS}}){
            peer.start=ticket(pair[0],pair[1],120);
            expect(UNSUPPORTED,peer.client::open);
        }
        peer.start=ticket(BROWSER,POLL,0);
        expect(TIMEOUT,peer.client::open);
        peer.start=response(429,"");
        expect(LIMITED,peer.client::open);
        peer.start=ticket(BROWSER,POLL,120);
        MiCloud.Ticket ticket=peer.client.open();
        int before=peer.calls;
        expect(TIMEOUT,()->peer.client.poll(new MiCloud.Ticket(BROWSER,POLL,System.nanoTime()-1)));
        check(peer.calls==before,"Expired ticket polled");
        for(int status:new int[]{204,408,504,200}){
            peer.polling=response(status,"");
            check(peer.client.poll(ticket)==null,"Pending authorization should remain pending");
        }
        peer.polling=response(200,obj("code",70036,"desc","untrusted external text").toString());
        expect(DENIED,()->peer.client.poll(ticket));
        peer.polling=response(410,"");
        expect(TIMEOUT,()->peer.client.poll(ticket));
        peer.polling=response(200,owner().put("code",0).put("passToken","invalid;cookie").toString());
        expect(DENIED,()->peer.client.poll(ticket));
        peer.polling=response(403,"");
        expect(EXPIRED,()->peer.client.poll(ticket));
        expect(EXPIRED,()->peer.client.fetch(NOW));
        for(String destination:new String[]{OUTSIDE,BROWSER,STS.replace("/healthapp/sts","/other")}){
            peer.sign=approval(destination);
            before=peer.calls;
            expect(UNSUPPORTED,peer::connect);
            check(peer.calls==before+1,"Untrusted destination followed");
        }
        peer.sign=response(200,obj("userId","00001").toString());
        expect(EXPIRED,peer::connect);
        peer.sign=approval(STS);
        peer.service=new Response(302,"",OUTSIDE,Collections.singletonMap("serviceToken",SESSION));
        before=peer.calls;
        expect(UNAVAILABLE,peer::connect);
        check(peer.calls==before+2,"Redirect followed");
        peer.service=new Response(200,"",null,Collections.singletonMap("passToken","unshared"));
        expect(EXPIRED,peer::connect);
    }

    private static void paginationAndFailures()throws Exception{
        for(int code:new int[]{-6,-10001,401,403,429}){
            Peer peer=new Peer();
            peer.health=(key,args)->peer.posts==1?page(null):obj("code",code);
            expect(code==429?LIMITED:EXPIRED,()->peer.connect().fetch(NOW));
            check(peer.posts==2,"Continued after service denial");
        }
        Peer bad=new Peer();
        bad.health=(key,args)->obj("code",999);
        expect(UNSUPPORTED,()->bad.connect().fetch(NOW));

        for(boolean repeated:new boolean[]{true,false}){
            Peer peer=new Peer();
            Health empty=peer.health;
            peer.health=(key,args)->{
                if(key.equals("heart_rate"))return page(repeated?"loop":"cursor"+peer.posts,
                        sample(NOW,obj("bpm",68)));
                if(key.equals("spo2"))return page(null,sample(NOW,obj("spo2",97)));
                return empty.answer(key,args);
            };
            MiCloud.Batch batch=peer.connect().fetch(NOW);
            check(batch.partial&&peer.posts==(repeated?2:8)+7,"Unbounded or prematurely stopped pagination");
            check(batch.rows.size()==1&&batch.rows.get(0).getJSONObject("data").length()==1
                    &&batch.rows.get(0).getJSONObject("data").getInt("spo2")==97,
                    "Incomplete category emitted or valid category lost");
        }
        Peer limited=new Peer();
        limited.health=(key,args)->page("cursor"+limited.posts);
        expect(UNSUPPORTED,()->limited.connect().fetch(NOW));
        check(limited.posts==24,"Missing total page budget");
        Peer partial=new Peer();
        partial.health=(key,args)->{
            if(key.equals("heart_rate"))return page(null,sample(NOW,obj("bpm",68)));
            throw new IOException();
        };
        MiCloud.Batch batch=partial.connect().fetch(NOW);
        check(batch.diagnostics.contains("今日步数 · 网络读取失败")&&batch.diagnostics.contains("主睡眠 · 未请求"),"Network diagnosis");
        check(batch.partial&&partial.posts==2&&batch.rows.size()==1
                &&batch.rows.get(0).getJSONObject("data").getInt("heartRate")==68,"Lost partial result");
    }

    private static void missingToday()throws Exception{
        Peer peer=new Peer();
        peer.allowToday=true;
        Health empty=peer.health;
        peer.health=(key,args)->{
            if(key.equals("steps"))return page(null,sample(MIDNIGHT-Rules.DAY,obj("steps",777)));
            if(key.equals("steps_raw"))return page(null,sample(NOW-60000,obj("steps",10)),
                    sample(NOW-60000,obj("steps",12)),sample(NOW,obj("steps",7)),
                    sample(MIDNIGHT-60000,obj("steps",55)),sample(NOW+60000,obj("steps",33)));
            return empty.answer(key,args);
        };
        MiCloud.Batch b=peer.connect().fetch(NOW);
        check(b.estimate.contains("估算 19 步"),"Missing local step estimate");
        check(b.rows.isEmpty(),"An estimate must not replace an official total");
    }

    private static void staleReports()throws Exception{
        Peer peer=new Peer();
        peer.allowToday=true;
        peer.health=(key,args)->{
            if(key.equals("sport"))return obj("code",0,"result",obj("sport_records",new JSONArray()));
            if(!key.equals("steps")&&!key.equals("sleep_daily"))return page(null);
            long offset=args.getLong("start_time")==MIDNIGHT/1000?0:Rules.DAY;
            JSONObject segment=obj("bedtime",(NOW-9*HOUR-offset)/1000,"wake_up_time",(NOW-HOUR-offset)/1000,
                    "duration",420,"is_nap","false");
            return page(null,sample(MIDNIGHT-offset,key.equals("steps")?obj("steps",offset==0?321:777):
                    obj("total_duration",420,"segment_details",new JSONArray().put(segment))));
        };
        MiCloud.Batch b=peer.connect().fetch(NOW);
        check(b.rows.size()==2&&peer.posts==10,"Yesterday-only response needs a bounded today-only query");
        check(b.rows.get(0).getJSONObject("data").getInt("steps")==321,"Stale steps leaked");
        check(b.rows.get(1).getJSONObject("data").getInt("sleepMinutes")==420,"Missing fresh sleep");
    }

    private static void dailyDiagnostics()throws Exception{
        for(int scenario=0;scenario<3;scenario++){
            final int mode=scenario;
            Peer peer=new Peer();
            peer.health=(key,args)->{
                if(key.equals("sport"))return obj("code",0,"result",obj("sport_records",new JSONArray()));
                if(key.equals("heart_rate")){
                    JSONObject[] readings=new JSONObject[75];
                    for(int i=0;i<75;i++)readings[i]=sample(NOW-i*60000L,obj("bpm",70));
                    return page(null,readings);
                }
                if(mode==0)return page(null);
                if(key.equals("steps"))return page(null,sample(MIDNIGHT,obj("steps",12345))
                        .put("update_time",(mode==1?NOW+HOUR:NOW)/1000));
                if(key.equals("sleep_daily")){
                    JSONObject segment=obj("bedtime",(NOW-8*HOUR)/1000,"wake_up_time",(NOW-HOUR)/1000,"duration",390);
                    return page(null,sample(MIDNIGHT,obj("total_duration",mode==1?399:390,
                            "segment_details",new JSONArray().put(segment))));
                }
                return page(null);
            };
            MiCloud.Batch b=peer.connect().fetch(NOW);
            check(b.rows.size()==60&&!b.partial,"Unexpected batch size or request failure");
            if(mode==0)check(b.diagnostics.equals("今日步数 · 云端未返回日报\n主睡眠 · 云端未返回日报\n睡眠明细 · 0 条 · 无法确认主睡眠"),"Missing reports");
            if(mode==1)check(b.diagnostics.contains("更新时间在未来")&&b.diagnostics.contains("分段时长异常"),"Invalid reports");
            if(mode==2)check(b.diagnostics.equals("今日步数 · 1 条日报 · 已读取\n主睡眠 · 1 条日报 · 已读取"),"Daily values lost at cap");
            if(mode!=2)for(JSONObject row:b.rows)check(row.getString("kind").equals("body"),"Invalid daily data leaked");
        }
    }

    private static void cancellation()throws Exception{
        Peer peer=new Peer();
        peer.connect();
        Thread.currentThread().interrupt();
        try{
            peer.client.fetch(NOW);
            throw new AssertionError("Interrupted fetch succeeded");
        }catch(InterruptedException expected){
            check(peer.posts==0,"Interrupted fetch made a call");
        }finally{Thread.interrupted();}
        MiHttp transport=new MiHttp(){
            @Override HttpsURLConnection open(URL url){throw new AssertionError("Network attempted after cancel");}
        };
        transport.cancel();
        try{
            new MiCloud(transport).open();
            throw new AssertionError("Cancelled transport accepted a request");
        }catch(IOException expected){ /* Closed before any connection. */ }
    }

    public static void main(String[] args)throws Exception{
        roundTrip();
        compatibility();
        regionalLogin();
        boundaries();
        paginationAndFailures();
        missingToday();
        check(MiRecords.estimateSteps(new JSONArray(),NOW).contains("云端返回 0 条"),"Empty response");
        JSONArray rejected=new JSONArray().put(sample(MIDNIGHT-1000,obj("steps",8)))
            .put(sample(NOW+1000,obj("steps",9))).put(obj("value",obj("steps",10)));
        String reason=MiRecords.estimateSteps(rejected,NOW);
        check(reason.contains("早于今天 1")&&reason.contains("未来 1")&&reason.contains("时间无效 1"),"Filter reasons");
        check(MiRecords.estimateSteps(new JSONArray().put(sample(NOW,obj("steps",0))),NOW)
                .contains("估算 0 步"),"Zero is a valid observation");
        staleReports();
        dailyDiagnostics();
        cancellation();
        System.out.println("MiCloudTest passed (synthetic peer only)");
    }
}
