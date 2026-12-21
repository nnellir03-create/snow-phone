package app.snowphone.sense;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.os.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONArray;
import org.json.JSONObject;

public final class SenseService extends Service {
    static final String STOP="app.snowphone.sense.STOP";
    static final String UPDATE="app.snowphone.sense.UPDATE";
    static volatile SenseService active;
    static volatile String status="已暂停";
    static volatile long lastAt;
    private volatile boolean running;
    private SharedPreferences settings;
    private Api api;
    private volatile Field field;
    android.location.Location homePoint(){
        Field source=field;
        return running&&source!=null?source.homePoint():null;
    }
    private final ScheduledExecutorService regular=Executors.newSingleThreadScheduledExecutor();
    private final ExecutorService requests=Executors.newSingleThreadExecutor();
    private final ExecutorService geocoder=Executors.newFixedThreadPool(2);
    private final AtomicBoolean pending=new AtomicBoolean(),arrivalPending=new AtomicBoolean();
    private final Handler ui=new Handler(Looper.getMainLooper());
    private volatile String done="";
    private long lastWrite;
    private final String channel="active";
    private static final int NOTIFICATION=6432;

    @Override public IBinder onBind(Intent i){return null;}
    static int types(Context c) {
        int combo=0;
        if(Field.location(c)) combo|=ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION;
        if(Field.steps(c)) combo|=ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH;
        if(Heart.allowed(c)&&Vault.prefs(c).contains("band"))combo|=ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE;
        if(Build.VERSION.SDK_INT<34)combo &= ~ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH;
        return combo;
    }
    private Notification notification(){
        int flags=PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE;
        PendingIntent open=PendingIntent.getActivity(this,1,new Intent(this,MainActivity.class),flags);
        PendingIntent stop=PendingIntent.getService(this,2,new Intent(this,SenseService.class).setAction(STOP),flags);
        return new Notification.Builder(this,channel).setSmallIcon(R.drawable.notify)
            .setContentTitle("Snow 现实感知正在运行").setContentText("后台记录与同步已授权的摘要")
            .setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true)
            .addAction(new Notification.Action.Builder(null,"暂停感知",stop).build()).build();
    }
    @Override public int onStartCommand(Intent intent,int flags,int startId){
        if(intent==null||STOP.equals(intent.getAction())){pause("已暂停");return START_NOT_STICKY;}
        if(running){schedule(false);return START_NOT_STICKY;}
        settings=Vault.prefs(this);
        try {
            NotificationManager n=getSystemService(NotificationManager.class);
            n.createNotificationChannel(new NotificationChannel(channel,"后台采集",NotificationManager.IMPORTANCE_LOW));
            int type=types(this);
            if(type==0&&Build.VERSION.SDK_INT>=34){pause("请先授权定位、计步或连接手环");return START_NOT_STICKY;}
            startForeground(NOTIFICATION,notification(),type);
            api=Vault.device(this);
            active=this; running=true; status="已连接，正在同步";
            field=new Field(this,()->schedule(true));
            field.start();
            regular.scheduleWithFixedDelay(()->sync(false),0,15,TimeUnit.MINUTES);
            requests.execute(this::poll);
        } catch(Exception e){pause("无法启动，请检查配对、定位服务和附近设备权限");}
        return START_NOT_STICKY;
    }
    private void schedule(boolean onlyFix){
        AtomicBoolean task=onlyFix?arrivalPending:pending;
        if(running&&!regular.isShutdown()&&task.compareAndSet(false,true)){
            regular.execute(()->{try{sync(onlyFix);}finally{task.set(false);}});

        }
    }
    static void clearLocal(Context c){
        Vault.prefs(c).edit().remove("queue").apply();
        lastAt=0;
    }
    private void pause(String why) {
        running=false;status=why;stopSelf();
    }
    private void handle(Api.Status ex) {
        if(ex.code==401||ex.code==409){
            running=false;
            ui.post(()->{
                if(active!=this)return;
                if(ex.code==401){
                    clearLocal(this);
                    Vault.clear(this);
                }
                pause(ex.code==401?"配对已失效，请重新配对":"存在未结束的连接，请稍后重启");
            });
        } else if(running)status="服务暂时不可用 · "+ex.code;
    }
    private synchronized void push(JSONObject body) throws Exception {
        // Keep the normal uploader below the server's one-write-per-second limit.
        if(!body.has("liveId")){
            long delay=lastWrite+1100-SystemClock.elapsedRealtime();
            if(delay>0)Thread.sleep(delay);
        }
        if(!running)throw new InterruptedException();
        if(!Field.location(this))body.remove("fix");
        JSONObject outbound=Api.withHome(body,()->Vault.home(this,body.getJSONObject("fix")));
        if(!running)throw new InterruptedException();
        if(api.sync(outbound)==null)return;
        lastWrite=SystemClock.elapsedRealtime();
        if(running){
            status="已连接";lastAt=System.currentTimeMillis();
            MiSync.acknowledge(this,body.optJSONArray("samples"));
        }
    }
    private JSONObject snapshot(boolean onlyFix) throws Exception {
        long now=System.currentTimeMillis();
        JSONObject packet=new JSONObject();
        JSONArray samples=new JSONArray();
        if(!onlyFix){
            boolean hasSteps=false;
            List<JSONObject> health=XiaomiSource.collect(this);
            now=System.currentTimeMillis();
            for(JSONObject s:health){
                if(samples.length()>=63)break;
                if(!Rules.fresh(s.optLong("at"),now))continue;
                if(s.getJSONObject("data").has("steps"))hasSteps=true;
                samples.put(s);
            }
            JSONObject phone=hasSteps?null:field.activity(now);
            if(phone!=null)samples.put(phone);
        }
        JSONObject fix=field.fix(false,onlyFix,geocoder);
        if(fix!=null)packet.put("fix",fix);
        return packet.put("samples",samples);
    }

    // Keep offline summaries in app-private encrypted storage and expire by measurement time.
    private JSONArray queue() throws Exception {
        String value=Vault.read(this,"queue");
        if(value==null)return new JSONArray();
        JSONArray saved=new JSONArray(value),out=new JSONArray();
        long now=System.currentTimeMillis();
        boolean health=XiaomiSource.authorized(this);
        for(int i=0;i<saved.length();i++){
            JSONObject item=saved.getJSONObject(i);
            JSONObject fix=item.optJSONObject("fix");
            if(!Field.location(this)||fix==null||!fix.has("resolve")||!Rules.fresh(fix.optLong("at"),now))item.remove("fix");
            JSONArray samples=item.getJSONArray("samples");
            for(int n=samples.length()-1;n>=0;n--){
                JSONObject s=samples.getJSONObject(n);
                if(!Rules.fresh(s.optLong("at"),now)||("phone".equals(s.optString("source"))&&!Field.steps(this))||
                   ("xiaomi".equals(s.optString("source"))&&!health))samples.remove(n);
            }
            if(samples.length()>0||item.has("fix"))out.put(item);
        }
        return out;
    }
    private void saveQueue(JSONArray items) throws Exception {
        synchronized(SenseService.class){
            if(!running || active!=this)return;
            if(items.length()==0)settings.edit().remove("queue").apply();
            else Vault.save(this,"queue",items.toString());
        }
    }
    private void sync(boolean onlyFix){
        if(!running)return;
        try{
            JSONArray items=queue();
            saveQueue(items);
            JSONObject body=snapshot(onlyFix);
            if(!running)return;
            if(body.has("fix")||body.getJSONArray("samples").length()>0)items.put(body);
            while(items.length()>96)items.remove(0);
            saveQueue(items);
            if(items.length()==0){if(!onlyFix)push(body);return;}
            while(running&&items.length()>0){
                try{push(items.getJSONObject(0));}
                catch(Api.Status ex){
                    if(ex.code==429){Thread.sleep(1500);push(items.getJSONObject(0));}
                    else if(ex.code!=400&&ex.code!=422)throw ex;
                    if(ex.code!=429)status="数据格式未被接收，已跳过";
                }
                items.remove(0);
                saveQueue(items);
            }
        }catch(Api.Status ex){handle(ex);}
        catch(Exception ex){if(running)status="本次同步未完成，稍后重试";}
    }
    private void poll(){
        int failures=0;
        while(running){
            try{
                JSONObject response=api.post("poll",new JSONObject());
                if(!running)return;
                JSONObject task=response.optJSONObject("request");
                if(task!=null&&!task.getString("id").equals(done)){
                    String id=task.getString("id");
                    JSONObject body=new JSONObject().put("liveId",id);
                    JSONArray samples=new JSONArray();
                    switch(task.getString("kind")){
                    case "heart":
                        int bpm=Heart.read(this);
                        if(bpm>0)samples.put(new JSONObject().put("kind","body").put("source","ble")
                            .put("at",System.currentTimeMillis()).put("data",new JSONObject().put("heartRate",bpm)));
                        break;
                    case "location":
                        JSONObject fix=field.fix(true,false,geocoder);
                        if(fix!=null&&Field.location(this))body.put("fix",fix);
                        break;
                    default:break;
                    }
                    push(body.put("samples",samples));
                    done=id;
                }
                failures=0;
                Thread.sleep(500);
            }catch(InterruptedException ex){return;}
            catch(Exception e){
                if(e instanceof Api.Status&&!Rules.retryPoll(((Api.Status)e).code,failures))handle((Api.Status)e);
                if(!running)return;
                try{Thread.sleep(Rules.backoff(failures++));}catch(InterruptedException ex){return;}
            }
        }
    }
    @Override public void onDestroy(){
        synchronized(SenseService.class){
            running=false;
            if(active==this){MiSync.cancel();if(status.startsWith("已连接"))status="已暂停";active=null;clearLocal(this);}
        }
        if(field!=null)field.close();
        regular.shutdownNow();requests.shutdownNow();geocoder.shutdownNow();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}
