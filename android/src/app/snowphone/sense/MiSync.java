package app.snowphone.sense;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONObject;
import java.io.IOException;
import java.util.*;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * One foreground authorization or background read at a time. No networking under
 * the vault lock. Revocation invalidates the owner of every in-flight operation.
 */
final class MiSync {
    private static final String KEY="mi.account.v1", INFO="mi.info", AFTER="mi.next", EXPIRED="mi.expired";
    private static final long MIN_DELAY=300_000L;
    private static final Object LOCK=Vault.class;
    private static volatile MiSync current;
    private static volatile String notice="";
    private static volatile boolean opening;
    private static List<JSONObject> first=Collections.emptyList();
    private static long fetched;
    private static volatile String estimate="";
    private static volatile String delivered="";
    private static volatile long lastOpen;
    private final MiHttp http=new MiHttp();
    private final MiCloud cloud=new MiCloud(http);
    private final Context context;
    private final SharedPreferences prefs;
    private final boolean login;
    private volatile String progress;
    private volatile Thread owner;

    interface Browser { void open(String url) throws Exception; }

    private MiSync(Context c,boolean login){
        context=c.getApplicationContext();
        prefs=Vault.prefs(context);
        this.login=login;
        progress=login?"正在获取小米授权页面…":"正在读取小米健康记录…";
    }
    static boolean enabled(Context c){return Vault.prefs(c).contains(KEY);}
    static boolean authorized(Context c){return enabled(c)&&!Vault.prefs(c).getBoolean(EXPIRED,false);}
    static boolean signingIn(){return opening;}
    static String status(Context c){
        MiSync job=current;
        if(job!=null)return job.progress;
        String state=Vault.prefs(c).getString(INFO,"");
        String banner=notice;
        if(!enabled(c))return banner.isEmpty()?"尚未连接小米账号":banner;
        if(Vault.prefs(c).getBoolean(EXPIRED,false))state="授权已失效，请重新连接";
        if(state.isEmpty())state="已连接，等待同步";
        if(!estimate.isEmpty()&&(fetched+28800000L)/86400000L==(System.currentTimeMillis()+28800000L)/86400000L)
            state+="\n"+estimate;
        if(!delivered.isEmpty())state+="\n"+delivered;
        return banner.isEmpty()?state:banner+"\n"+state;
    }
    // Only a successful server reply to a batch containing Xiaomi samples counts.
    static void acknowledge(Context context,org.json.JSONArray samples){
        synchronized(LOCK){
            if(!authorized(context)||samples==null)return;
            boolean xiaomi=false,steps=false,sleep=false;
            for(int i=0;i<samples.length();i++){
                JSONObject row=samples.optJSONObject(i);
                if(row!=null&&"xiaomi".equals(row.optString("source"))){
                    xiaomi=true;
                    JSONObject data=row.optJSONObject("data");
                    if(data==null)continue;
                    steps|=!data.isNull("steps");
                    sleep|=!data.isNull("sleepMinutes");
                }
            }
            if(xiaomi)delivered="上次上传至小手机 · "+time(System.currentTimeMillis())
                    +"\n该批步数"+(steps?"已包含":"未包含")+" · 主睡眠"+(sleep?"已包含":"未包含");
        }
    }
    static int retrySeconds(){
        long started=lastOpen;
        if(started==0)return 0;
        long left=TimeUnit.SECONDS.toNanos(10)-(System.nanoTime()-started);
        return left<=0?0:(int)TimeUnit.NANOSECONDS.toSeconds(left-1)+1;
    }
    static void start(Context context,Browser browser){
        synchronized(LOCK){
            if(current!=null||!Vault.prefs(context).contains("device"))return;
            if(retrySeconds()>0)return;
            lastOpen=System.nanoTime();
            MiSync job=new MiSync(context,true);
            current=job;
            opening=true;
            notice="";
            new Thread(()->job.run(browser),"xiaomi-consent").start();
        }
    }

    private boolean valid(){
        return current==this&&prefs.contains("device")&&!Thread.currentThread().isInterrupted();
    }
    private void check() throws InterruptedException {
        if(!valid())throw new InterruptedException();
    }
    private String waitForApproval(MiCloud.Ticket ticket,CountDownLatch connected) throws Exception {
        while(true){
            check();
            long started=System.nanoTime();
            try{
                String session=cloud.poll(ticket,connected::countDown);
                if(session!=null)return session;
            }catch(java.net.SocketTimeoutException retry){
                if(connected.getCount()!=0)throw retry;
            }
            check();
            long now=System.nanoTime();
            if(now>=ticket.expires)throw new MiCloud.Failure(MiCloud.Problem.TIMEOUT);
            // Limit rapid empty responses without adding a gap after a long read.
            long pause=TimeUnit.SECONDS.toNanos(3)-(now-started);
            if(pause>0)TimeUnit.NANOSECONDS.sleep(Math.min(pause,ticket.expires-now));
        }
    }
    private String authorize(Browser browser) throws Exception {
        MiCloud.Ticket ticket=cloud.open();
        check();
        progress="正在连接小米确认服务…";
        CountDownLatch connected=new CountDownLatch(1);
        FutureTask<String> approval=new FutureTask<String>(()->waitForApproval(ticket,connected)){
            @Override protected void done(){connected.countDown();}
        };
        new Thread(approval,"xiaomi-approval").start();
        try{
            if(!connected.await(ticket.expires-System.nanoTime(),TimeUnit.NANOSECONDS))
                throw new MiCloud.Failure(MiCloud.Problem.TIMEOUT);
            check();
            // Give the connected worker time to send the GET and surface immediate errors.
            // A response received before the owner even sees the page is not consent.
            try{
                approval.get(250,TimeUnit.MILLISECONDS);
                throw new MiCloud.Failure(MiCloud.Problem.DENIED);
            }catch(TimeoutException waiting){
                check();
                if(System.nanoTime()>=ticket.expires)throw new MiCloud.Failure(MiCloud.Problem.TIMEOUT);
                progress="请在小米账号页面确认一次，再返回这里";
                browser.open(ticket.browser);
            }
            check();
            try{
                return approval.get(ticket.expires-System.nanoTime(),TimeUnit.NANOSECONDS);
            }catch(TimeoutException expired){
                throw new MiCloud.Failure(MiCloud.Problem.TIMEOUT);
            }
        }catch(ExecutionException failed){
            Throwable cause=failed.getCause();
            if(cause instanceof Exception)throw (Exception)cause;
            throw new IllegalStateException();
        }finally{
            if(approval.cancel(true))http.cancel();
        }
    }
    private static String time(long now){
        return new java.text.SimpleDateFormat("MM/dd HH:mm",Locale.CHINA).format(new Date(now));
    }
    private static String description(MiCloud.Batch batch,long now){
        Set<String> kinds=new LinkedHashSet<>();
        for(JSONObject sample:batch.rows){
            switch(sample.optString("kind")){
                case "body":kinds.add("身体");break;
                case "sleep":kinds.add("睡眠");break;
                case "activity":kinds.add("运动");break;
            }
        }
        String detail=batch.rows.isEmpty()?"近 24 小时暂无记录":
            "读到 "+batch.rows.size()+" 组 · "+String.join(" / ",kinds);
        return (batch.partial?"部分读取成功":"小米云已连接")+" · "+time(now)+"\n"+detail+"\n"+batch.diagnostics;
    }
    private List<JSONObject> run(Browser browser){
        owner=Thread.currentThread();
        try{
            check();
            String account=login?authorize(browser):Vault.read(context,KEY);
            check();
            progress="正在连接小米运动健康…";
            String updated=cloud.connect(account);
            synchronized(LOCK){
                check();
                if(!login&&!updated.equals(account))Vault.save(context,KEY,updated);
                progress="正在读取最近 24 小时的摘要…";
            }
            long now=System.currentTimeMillis();
            MiCloud.Batch batch=cloud.fetch(now);
            synchronized(LOCK){
                check();
                if(login){
                    if(batch.rows.isEmpty()){
                        notice="未读到近 24 小时的记录，原来源未变。请先在小米运动健康同步\n"+batch.diagnostics;
                        return Collections.emptyList();
                    }
                    Vault.save(context,KEY,updated);
                    delivered="";
                    XiaomiSource.disconnect(context);
                    SenseService.clearLocal(context);
                }
                prefs.edit().putString(INFO,description(batch,now))
                    .putLong(AFTER,now+MIN_DELAY).remove(EXPIRED).apply();
                notice="";
                estimate=batch.estimate;
                fetched=now;
                first=batch.rows;
                return batch.rows;
            }
        }catch(Exception e){
            synchronized(LOCK){
                if(valid())fail(e);
            }
            return Collections.emptyList();
        }finally{
            synchronized(LOCK){
                if(current==this){current=null;opening=false;}
            }
        }
    }
    private void fail(Exception e){
        MiCloud.Problem error=e instanceof MiCloud.Failure?((MiCloud.Failure)e).reason:null;
        String message;
        if(error==MiCloud.Problem.TIMEOUT)message="登录链接已过期，请重新连接";
        else if(error==MiCloud.Problem.EXPIRED||error==MiCloud.Problem.DENIED)message="小米授权未完成或已过期，请重新连接";
        else if(error==MiCloud.Problem.LIMITED)message="小米请求频繁，请稍后重试";
        else if(error==MiCloud.Problem.UNSUPPORTED||e instanceof org.json.JSONException
                ||e instanceof IllegalArgumentException)message="小米接口返回格式暂不支持";
        else if(e instanceof IOException||error==MiCloud.Problem.UNAVAILABLE)message="小米服务暂时无法连接，请检查网络";
        else if(e instanceof android.content.ActivityNotFoundException)message="未找到浏览器，请设置默认浏览器";
        else message="小米连接失败，请稍后重试";
        if(login){notice=message+" · 原来源未变";return;}
        SharedPreferences.Editor edit=prefs.edit().putString(INFO,message);
        if(error==MiCloud.Problem.EXPIRED||error==MiCloud.Problem.DENIED){
            edit.putBoolean(EXPIRED,true);
            first=Collections.emptyList();
        }
        if(error==MiCloud.Problem.LIMITED)edit.putLong(AFTER,System.currentTimeMillis()+30*60_000L);
        edit.apply();
    }

    // The first sync after sign-in can reuse the preview, without an extra cloud read.
    static List<JSONObject> collect(Context context){
        MiSync job;
        synchronized(LOCK){
            if(!authorized(context)||current!=null)return Collections.emptyList();
            long now=System.currentTimeMillis();
            long remaining=Vault.prefs(context).getLong(AFTER,0)-now;
            if(remaining>0&&remaining<=30*60_000L){
                if(now>=fetched&&now-fetched<MIN_DELAY)return first;
                return Collections.emptyList();
            }
            first=Collections.emptyList();fetched=0;estimate="";
            job=new MiSync(context,false);
            job.prefs.edit().putLong(AFTER,now+MIN_DELAY).apply();
            current=job;
            notice="";
        }
        return job.run(null);
    }
    static void cancel(){
        synchronized(LOCK){
            MiSync job=current;
            if(job==null)return;
            current=null;
            opening=false;
            if(job.login)notice="已取消登录，原来源未变";
            else job.prefs.edit().remove(AFTER).apply();
            Thread thread=job.owner;
            if(thread!=null&&job.login)thread.interrupt();
            new Thread(job.http::cancel,"xiaomi-stop").start();
        }
    }
    static void forget(Context c){
        synchronized(LOCK){
            cancel();
            first=Collections.emptyList();fetched=0;estimate="";notice="";delivered="";
            Vault.prefs(c).edit().remove(KEY).remove(INFO).remove(AFTER).remove(EXPIRED).remove("queue").apply();
        }
    }
}
