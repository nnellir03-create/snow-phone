package app.snowphone.sense;

import android.app.job.*;
import android.content.*;
import org.json.*;
import java.util.concurrent.atomic.AtomicBoolean;

/** When only file import is enabled, the OS schedules sync without location or BLE permissions. */
public final class SnapshotJob extends JobService {
    private static final int ID=68;
    private volatile AtomicBoolean active;

    static boolean enabled(Context c){
        return c.getSystemService(JobScheduler.class).getPendingJob(ID)!=null;
    }
    static boolean begin(Context c){
        JobInfo job=new JobInfo.Builder(ID,new ComponentName(c,SnapshotJob.class))
                .setPeriodic(Rules.SYNC).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).build();
        if(c.getSystemService(JobScheduler.class).schedule(job)!=JobScheduler.RESULT_SUCCESS)return false;
        SenseService.status="健康摘要按系统调度同步";
        return true;
    }
    static void end(Context c){
        c.getSystemService(JobScheduler.class).cancel(ID);
    }
    static void once(Context c,AtomicBoolean keep) throws Exception {
        Api api=Vault.device(c);
        JSONArray samples=new JSONArray();
        for(JSONObject s:XiaomiSource.collect(c))if(samples.length()<64)samples.put(s);
        if(samples.length()==0)throw new IllegalArgumentException(MiSync.enabled(c)
            ?"暂无新摘要，请查看小米运动健康卡片":"暂无可同步的健康摘要");
        if(!keep.get()||!XiaomiSource.authorized(c))return;
        api.post("sync",new JSONObject().put("samples",samples));
        MiSync.acknowledge(c,samples);
        SenseService.lastAt=System.currentTimeMillis();
    }
    @Override public boolean onStartJob(JobParameters p){
        AtomicBoolean current=new AtomicBoolean(true);
        active=current;
        new Thread(()->{
            try{
                once(this,current);
                if(current.get())SenseService.status="健康摘要已同步";
            }catch(Api.Status e){
                if(current.get()&&e.code==401){
                    SenseService.status="配对已失效，请重新配对";
                    Vault.clear(this);
                    end(this);
                }
            }catch(Exception e){if(current.get())SenseService.status="健康摘要待下一次同步";}
            finally{if(current.get())jobFinished(p,false);}
        }).start();
        return true;
    }
    @Override public boolean onStopJob(JobParameters p){
        if(active!=null){active.set(false);MiSync.cancel();}
        return false;
    }
}
