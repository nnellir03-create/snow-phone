package app.snowphone.sense;

import org.json.JSONObject;
import java.net.URL;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;

final class Api {
    static final String DEFAULT = "https://private.snowphone.app";
    final String origin;
    private final String token;

    Api(String origin,String token) {
        this.origin = Rules.origin(origin);
        this.token = token;
    }
    static final class Status extends IOException {
        final int code;
        Status(int code) { this.code = code; }
    }
    private static double approximate(double coordinate) {
        return java.math.BigDecimal.valueOf(coordinate).setScale(2,java.math.RoundingMode.HALF_UP).doubleValue();
    }
    static JSONObject fix(double latitude,double longitude,float accuracy,long at,boolean resolve,
                          Boolean moving,java.util.concurrent.Callable<String> describe) throws Exception {
        JSONObject data=new JSONObject().put("at",at).put("resolve",resolve);
        if(!resolve)return data.put("latitude",approximate(latitude)).put("longitude",approximate(longitude))
            .put("accuracy",1000);
        data.put("latitude",latitude).put("longitude",longitude).put("accuracy",accuracy);
        if(moving!=null)data.put("moving",moving);
        String place=describe.call();
        if(!place.isEmpty())data.put("place",place);
        return data;
    }
    // Add the decision only to the outgoing packet. Never cache it in the retry queue.
    static JSONObject withHome(JSONObject body,java.util.concurrent.Callable<Boolean> check) throws Exception {
        JSONObject fix=body.optJSONObject("fix");
        if(fix==null||!fix.optBoolean("resolve",false))return body;
        Boolean home=check.call();
        if(home==null)return body;
        JSONObject copy=new JSONObject(body.toString());
        copy.getJSONObject("fix").put("home",home);
        return copy;
    }
    JSONObject sync(JSONObject body) throws Exception {
        try{return post("sync",body);}
        catch(Status e){
            // The server may have closed an expired live request. Keep the foreground service running.
            if(e.code==409&&body.has("liveId"))return null;
            throw e;
        }
    }
    JSONObject post(String action,JSONObject body) throws Exception {
        if (!action.equals("pair") && token == null) throw new Status(401);
        HttpsURLConnection http=(HttpsURLConnection)new URL(origin+"/api/sense/"+action).openConnection();
        http.setInstanceFollowRedirects(false);
        http.setUseCaches(false);
        http.setConnectTimeout(6000);
        http.setReadTimeout("poll".equals(action) ? 28000 : 12000);
        http.setRequestMethod("POST");
        http.setRequestProperty("Content-Type","application/json");
        http.setRequestProperty("Origin",origin);
        if (token!=null) http.setRequestProperty("X-SP-Sense",token);
        byte[] data = body.toString().getBytes(StandardCharsets.UTF_8);
        http.setDoOutput(true);
        http.setFixedLengthStreamingMode(data.length);
        try {
            try(OutputStream out=http.getOutputStream()){out.write(data);}
            int status=http.getResponseCode();
            if(status<200 || status>=300)throw new Status(status);
            if(status==204)return new JSONObject();
            try(InputStream in=http.getInputStream()){
                ByteArrayOutputStream bytes=new ByteArrayOutputStream();
                byte[] buf=new byte[4096]; int count;
                while((count=in.read(buf))!=-1){
                    if(bytes.size()+count>65_536)throw new IOException();
                    bytes.write(buf,0,count);
                }
                return new JSONObject(new String(bytes.toByteArray(),StandardCharsets.UTF_8));
            }
        } finally { http.disconnect(); }
    }
}
