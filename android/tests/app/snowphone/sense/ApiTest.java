package app.snowphone.sense;

import java.net.*;
import java.io.*;
import java.security.cert.Certificate;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

// URL stream handler operates only in this test JVM. No socket, live URL or account needed.
public final class ApiTest {
    static int calls,code=200,checks;
    static Stub last;
    static String reply="{\"ok\":true}";
    static final class Stub extends HttpsURLConnection {
        final ByteArrayOutputStream sent = new ByteArrayOutputStream();
        boolean closed;
        Stub(URL u){super(u);}
        @Override public void connect(){}
        @Override public OutputStream getOutputStream(){return sent;}
        @Override public InputStream getInputStream(){return new ByteArrayInputStream(reply.getBytes(StandardCharsets.UTF_8));}
        @Override public int getResponseCode(){return code;}
        @Override public String getCipherSuite(){return "";}
        @Override public Certificate[] getLocalCertificates(){return null;}
        @Override public Certificate[] getServerCertificates(){return null;}
        @Override public void disconnect(){closed=true;}
        @Override public boolean usingProxy(){return false;}
    }
    static void check(boolean ok) {if(!ok)throw new AssertionError(checks+1);checks++;}
    public static void main(String[] args) throws Exception {
        URL.setURLStreamHandlerFactory(protocol->new URLStreamHandler(){
            @Override protected URLConnection openConnection(URL u){
                if(!"https".equals(protocol)||!"example.invalid".equals(u.getHost()))throw new AssertionError();
                calls++;
                return last=new Stub(u);
            }
        });
        String host="https://example.invalid";
        Api newPhone=new Api(host,null);
        try{newPhone.post("sync",new JSONObject());throw new AssertionError();}
        catch(Api.Status ex){check(ex.code==401&&calls==0);}
        JSONObject initial=new JSONObject().put("code",Rules.code("0123456789abcdef"));
        check(newPhone.post("pair",initial).getBoolean("ok"));
        check(last.sent.toString("UTF-8").equals(initial.toString()));
        check(last.getURL().getPath().equals("/api/sense/pair")&&last.closed);
        check(last.getRequestProperty("X-SP-Sense")==null);
        String stub=java.util.UUID.randomUUID().toString();
        Api phone=new Api(host,stub);
        JSONObject message=new JSONObject().put("samples",new JSONArray())
            .put("fix",new JSONObject().put("place","模拟地名").put("latitude",0).put("longitude",0).put("accuracy",20).put("at",1));
        phone.post("sync",message);
        check(last.getRequestMethod().equals("POST")&&!last.getInstanceFollowRedirects());
        check(last.getRequestProperty("X-SP-Sense").equals(stub)&&last.getRequestProperty("Origin").equals(host));
        check(last.getURL().toString().equals(host+"/api/sense/sync"));
        check(last.sent.toString("UTF-8").equals(message.toString()));
        check(!last.sent.toString("UTF-8").contains(stub));
        reply="{\"request\":{\"kind\":\"heart\",\"id\":\"fake\"}}";
        check(phone.post("poll",new JSONObject()).getJSONObject("request").getString("kind").equals("heart"));
        check(last.getReadTimeout()>20000);
        for(int failure:new int[]{301,307,401,409,429,500}){
            int count=calls;code=failure;
            try{phone.post("sync",message);throw new AssertionError();}
            catch(Api.Status e){check(e.code==failure&&calls==count+1&&last.closed);}
        }
        code=409;
        JSONObject live=new JSONObject().put("liveId",stub).put("samples",new JSONArray());
        check(phone.sync(live)==null&&last.closed);
        try{phone.sync(message);throw new AssertionError();}
        catch(Api.Status e){check(e.code==409);}
        code=401;
        try{phone.sync(live);throw new AssertionError();}
        catch(Api.Status e){check(e.code==401);}
        code=200;
        JSONObject weather=Api.fix(12.345,-23.455,8,3,false,true,()->{
            throw new AssertionError("Weather must not invoke a geocoder");
        });
        message.put("fix",weather);
        phone.sync(message);
        JSONObject sent=new JSONObject(last.sent.toString("UTF-8")).getJSONObject("fix");
        check(!sent.getBoolean("resolve")&&sent.length()==5);
        check(sent.getDouble("latitude")==12.35&&sent.getDouble("longitude")==-23.46);
        check(sent.getLong("at")==3&&sent.getInt("accuracy")==1000);
        check(!sent.has("place")&&!sent.has("moving"));
        JSONObject exact=Api.fix(12.345,-23.455,8,3,true,false,()->"模拟地点");
        check(exact.getBoolean("resolve")&&!exact.getBoolean("moving"));
        check(exact.getDouble("latitude")==12.345&&exact.getDouble("longitude")==-23.455);
        check(exact.getLong("at")==3&&exact.getInt("accuracy")==8);
        check("模拟地点".equals(exact.getString("place")));
        JSONObject unnamed=Api.fix(10.111,10.999,50,4,true,null,()->"");
        check(unnamed.getBoolean("resolve")&&!unnamed.has("place")&&!unnamed.has("moving"));
        check(Api.withHome(message,()->{throw new AssertionError("Weather accessed home");})==message);
        check(Api.withHome(live,()->{throw new AssertionError("Heart accessed home");})==live);
        message.put("fix",exact);
        phone.sync(Api.withHome(message,()->true));
        JSONObject tagged=new JSONObject(last.sent.toString("UTF-8")).getJSONObject("fix");
        check(tagged.getBoolean("home")&&tagged.length()==exact.length()+1);
        check(!exact.has("home")&&!message.getJSONObject("fix").has("home"));
        check(!Api.withHome(message,()->false).getJSONObject("fix").getBoolean("home"));
        check(!Api.withHome(message,()->null).getJSONObject("fix").has("home"));
        code=204;phone.post("unpair",new JSONObject());check(last.closed);
        code=200;reply=new String(new char[65537]);
        try{phone.post("poll",new JSONObject());throw new AssertionError();}catch(IOException e){check(last.closed);}
        System.out.println("Android wire contract: "+checks+" synthetic checks passed");
    }
}
