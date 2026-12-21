package app.snowphone.sense;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.*;
import javax.crypto.Cipher;
import javax.crypto.spec.SecretKeySpec;
import org.json.*;

/**
 * Read-only CN client for an account the owner explicitly approves in the browser.
 * Protocol interoperability: body-sense-bridge@7db3173 and mi-fitness-health@640a563.
 * See android/THIRD_PARTY_NOTICES.txt. All returned URLs are scoped to their purpose.
 */
final class MiCloud {
    private static final String ACCOUNT="https://account.xiaomi.com";
    private static final String HEALTH="https://hlth.io.mi.com";
    private static final String START="&&&START&&&";
    private static final String RAW="/app/v1/data/get_fitness_data_by_time";
    private static final String DAILY="/app/v1/data/get_aggregated_fitness_data_by_time";
    private static final String SPORT="/app/v1/data/get_sport_records_by_time";
    private static final int TIMEOUT=15_000;
    private final MiHttp http;
    private final SecureRandom random=new SecureRandom();
    private String cookies;
    private byte[] security;
    private int remaining;
    private long deadline;

    MiCloud(MiHttp http){this.http=http;}
    enum Problem { EXPIRED, DENIED, TIMEOUT, LIMITED, UNSUPPORTED, UNAVAILABLE }
    static final class Failure extends Exception {
        private static final long serialVersionUID=1L;
        final Problem reason;
        Failure(Problem value){super(value.name());reason=value;}
    }
    static final class Ticket {
        final String browser;
        final String poll;
        final long expires;
        Ticket(String browser,String poll,long expires){
            this.browser=browser;this.poll=poll;this.expires=expires;
        }
    }
    static final class Batch {
        final List<JSONObject> rows;
        final boolean partial;
        Batch(List<JSONObject> rows,boolean partial){this.rows=rows;this.partial=partial;}
    }

    private static JSONObject object(String data) throws Exception {
        if(data.startsWith(START))data=data.substring(START.length());
        XiaomiSnapshot.checkNesting(data);
        JSONTokener reader=new JSONTokener(data);
        Object parsed=reader.nextValue();
        if(!(parsed instanceof JSONObject)||reader.nextClean()!=0)throw new Failure(Problem.UNSUPPORTED);
        return (JSONObject)parsed;
    }
    private static void check(MiHttp.Response reply) throws Failure {
        if(reply.status==429)throw new Failure(Problem.LIMITED);
        if(reply.status==401||reply.status==403)throw new Failure(Problem.EXPIRED);
        if(reply.status<200||reply.status>=300)throw new Failure(Problem.UNAVAILABLE);
    }
    private static boolean host(String url,String...hosts){
        return MiHttp.allowed(url)&&Arrays.asList(hosts).contains(URI.create(url).getHost().toLowerCase(Locale.ROOT));
    }
    Ticket open() throws Exception {
        // qs is itself an encoded query parameter, matching the upstream request.
        String url=ACCOUNT+"/longPolling/loginUrl?_qrsize=480&qs=%253Fsid%253Dxiaomiio%2526_json%253Dtrue"
                +"&callback=https%3A%2F%2Fsts.api.io.mi.com%2Fsts&_hasLogo=false&sid=xiaomiio"
                +"&serviceParam=&_locale=zh_CN&_dc="+System.currentTimeMillis();
        MiHttp.Response reply=http.request(url,Collections.emptyMap(),null,TIMEOUT);
        check(reply);
        JSONObject info=object(reply.body);
        String browser=info.optString("loginUrl"),poll=info.optString("lp");
        if(!MiHttp.loginAddress(browser,true)||!MiHttp.loginAddress(poll,false)||browser.equals(poll))
            throw new Failure(Problem.UNSUPPORTED);
        int seconds=Math.min(300,info.optInt("timeout",300));
        if(seconds<=0)throw new Failure(Problem.TIMEOUT);
        return new Ticket(browser,poll,System.nanoTime()+seconds*1_000_000_000L);
    }

    private static String credentials(JSONObject data) throws Exception {
        String uid=data.optString("userId","");
        Object token=data.opt("passToken");
        if(!uid.matches("[0-9]{1,24}")||!(token instanceof String)||!validValue((String)token))
            throw new Failure(Problem.DENIED);
        return new JSONObject().put("userId",uid).put("passToken",token).toString();
    }
    private static boolean validValue(String value){
        return value!=null&&value.length()>0&&value.length()<=8192
                &&value.matches("[!-~]+")&&value.indexOf(';')<0&&value.indexOf(',')<0;
    }
    String poll(Ticket ticket) throws Exception { return poll(ticket,null); }
    String poll(Ticket ticket,Runnable connected) throws Exception {
        long left=(ticket.expires-System.nanoTime())/1_000_000L;
        if(left<=0)throw new Failure(Problem.TIMEOUT);
        MiHttp.Response reply=http.request(ticket.poll,Collections.emptyMap(),null,(int)Math.min(35_000,left),connected);
        if(System.nanoTime()>=ticket.expires||reply.status==410)throw new Failure(Problem.TIMEOUT);
        if(reply.status==204||reply.status==408||reply.status==504)return null;
        check(reply);
        if(reply.body.trim().isEmpty())return null;
        JSONObject result=object(reply.body);
        int code=result.optInt("code",-1);
        if(code==70036)throw new Failure(Problem.DENIED);
        if(code!=0||!result.has("userId"))return null;
        return credentials(result);
    }

    // Only the account host receives the browser-approved credential. Exchange it for
    // a short-lived service session, which never enters persistent storage.
    String connect(String saved) throws Exception {
        JSONObject owner=object(saved);
        credentials(owner);
        String cookie="userId="+owner.getString("userId")+"; passToken="+owner.getString("passToken");
        MiHttp.Response sign=http.request(ACCOUNT+"/pass/serviceLogin?_json=true&sid=miothealth",
                Collections.singletonMap("Cookie",cookie),null,TIMEOUT);
        check(sign);
        JSONObject info=object(sign.body);
        if(info.optInt("code",0)!=0||!owner.getString("userId").equals(info.optString("userId")))
            throw new Failure(Problem.EXPIRED);
        String url=info.optString("location");
        if(!host(url,"sts-hlth.io.mi.com","hlth.io.mi.com")||
                !"/healthapp/sts".equals(URI.create(url).getPath()))throw new Failure(Problem.UNSUPPORTED);
        security=Base64.getDecoder().decode(info.getString("ssecurity"));
        if(security.length<8||security.length>256)throw new Failure(Problem.UNSUPPORTED);
        MiHttp.Response service=http.request(url,Collections.emptyMap(),null,TIMEOUT);
        check(service);
        StringBuilder join=new StringBuilder();
        for(Map.Entry<String,String> field:service.cookies.entrySet()){
            if("passToken".equalsIgnoreCase(field.getKey())||!validValue(field.getValue()))continue;
            if(join.length()>0)join.append("; ");
            join.append(field.getKey()).append('=').append(field.getValue());
        }
        if(join.length()==0)throw new Failure(Problem.EXPIRED);
        cookies=join.toString();
        return info.optString("passToken","").isEmpty()?saved:credentials(info);
    }

    // Legacy wire format required by the provider inside TLS. Local storage uses Vault.
    private static String b64(byte[] data){return Base64.getEncoder().encodeToString(data);}
    private static byte[] bytes(String data){return data.getBytes(StandardCharsets.UTF_8);}
    private static String enc(String data) throws IOException {return URLEncoder.encode(data,"UTF-8");}
    static byte[] transform(byte[] key,byte[] input) throws GeneralSecurityException {
        Cipher c;
        try {c=Cipher.getInstance("ARC4");}
        catch(GeneralSecurityException absent){c=Cipher.getInstance("ARCFOUR");}
        c.init(Cipher.ENCRYPT_MODE,new SecretKeySpec(key,"ARCFOUR"));
        c.update(new byte[1024]);
        return c.doFinal(input);
    }
    private static String sign(String path,String data,String hash,byte[] key) throws GeneralSecurityException {
        String value="POST&"+path+"&data="+data+(hash==null?"":"&rc4_hash__="+hash)+"&"+b64(key);
        return b64(MessageDigest.getInstance("SHA-1").digest(bytes(value)));
    }
    static String form(String path,String json,byte[] key,byte[] nonce) throws Exception {
        String hash=sign(path,json,null,key);
        String data=b64(transform(key,bytes(json)));
        String encryptedHash=b64(transform(key,bytes(hash)));
        return "data="+enc(data)+"&rc4_hash__="+enc(encryptedHash)
                +"&signature="+enc(sign(path,data,encryptedHash,key))+"&_nonce="+enc(b64(nonce));
    }
    private JSONObject request(String path,JSONObject payload) throws Exception {
        if(--remaining<0||System.nanoTime()>=deadline)throw new Failure(Problem.UNAVAILABLE);
        byte[] nonce=new byte[12];
        random.nextBytes(nonce);
        ByteBuffer.wrap(nonce).putInt(8,(int)(System.currentTimeMillis()/60_000L));
        MessageDigest sha=MessageDigest.getInstance("SHA-256");
        sha.update(security);
        byte[] key=sha.digest(nonce);
        MiHttp.Response res=http.request(HEALTH+path,Collections.singletonMap("Cookie",cookies),
                form(path,payload.toString(),key,nonce),TIMEOUT);
        check(res);
        byte[] payloadBytes=Base64.getDecoder().decode(res.body.trim());
        JSONObject reply=object(new String(transform(key,payloadBytes),StandardCharsets.UTF_8));
        switch(reply.optInt("code",Integer.MIN_VALUE)){
            case 0:return reply.getJSONObject("result");
            case 401:case 403:case -6:case -10001:throw new Failure(Problem.EXPIRED);
            case 429:throw new Failure(Problem.LIMITED);
            default:throw new Failure(Problem.UNSUPPORTED);
        }
    }

    private JSONArray pages(String id,long now) throws Exception {
        boolean daily=id.equals("steps")||id.equals("calories")||id.equals("sleep_daily");
        boolean sport=id.equals("sport");
        String path=sport?SPORT:daily?DAILY:RAW;
        long start=(now-Rules.DAY)/1000;
        // Daily reports are indexed by midnight in mainland China.
        if(daily)start=(start+28800)/86400*86400-28800;
        JSONObject args=new JSONObject().put("start_time",start).put("end_time",now/1000);
        if(!sport)args.put("key",id.startsWith("sleep_")?"sleep":id);
        if(sport)args.put("limit",50);
        if(daily)args.put("tag","daily_report").put("limit",100);
        JSONArray items=new JSONArray();
        Set<String> cursors=new HashSet<>();
        for(int page=0;page<8;page++){
            JSONObject result=request(path,args);
            JSONArray part=result.getJSONArray(sport?"sport_records":"data_list");
            if(items.length()+part.length()>12000)throw new Failure(Problem.UNSUPPORTED);
            for(int i=0;i<part.length();i++)items.put(part.get(i));
            if(!result.optBoolean("has_more",false))return items;
            String next=result.optString("next_key","");
            if(next.isEmpty()||next.length()>4096||!cursors.add(next))break;
            args.put("next_key",next);
        }
        throw new Failure(Problem.UNSUPPORTED);
    }
    Batch fetch(long now) throws Exception {
        if(cookies==null)throw new Failure(Problem.EXPIRED);
        remaining=24;
        deadline=System.nanoTime()+65_000_000_000L;
        Map<String,JSONArray> all=new LinkedHashMap<>();
        boolean partial=false;
        for(String key:new String[]{"heart_rate","steps","sleep_daily","spo2","stress","calories","sport","sleep_raw"}){
            if(Thread.currentThread().isInterrupted())throw new InterruptedException();
            try{
                all.put(key,pages(key,now));
            }catch(Failure f){
                if(f.reason==Problem.EXPIRED||f.reason==Problem.LIMITED)throw f;
                partial=true;
                if(f.reason==Problem.UNAVAILABLE)break;
            }catch(IOException ex){
                if(all.isEmpty())throw ex;
                partial=true;
                break;
            }catch(JSONException|IllegalArgumentException malformed){
                partial=true;
            }
        }
        if(all.isEmpty())throw new Failure(Problem.UNSUPPORTED);
        return new Batch(MiRecords.parse(all,now),partial);
    }
}
