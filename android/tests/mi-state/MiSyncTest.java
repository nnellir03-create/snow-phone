package app.snowphone.sense;
import android.content.*;
import org.json.JSONObject;
import java.util.*;
import java.util.concurrent.*;
import java.lang.reflect.Field;

class Vault {
  static final SharedPreferences p=new SharedPreferences();
  static int reads,saves;
  static SharedPreferences prefs(Context c){return p;}
  static String read(Context c,String k){reads++;return p.getString(k,null);}
  static void save(Context c,String k,String v){saves++;p.edit().putString(k,v).apply();}
}
class XiaomiSource {
  static boolean connected;
  static void disconnect(Context c){connected=false;}
}
class SenseService {
  static int clears;
  static void clearLocal(Context c){clears++;}
}
class MiHttp {void cancel(){}}
class MiCloud {
  static volatile int opens,connects,fetches,polls;
  static volatile CountDownLatch started,release,entered,handshake,approved,closed;
  static volatile boolean failBeforeConnect,failAtPoll,pendingOnce;
  static volatile boolean empty;
  static volatile Problem failure;
  static volatile Thread worker;
  enum Problem {TIMEOUT,EXPIRED,DENIED,LIMITED,UNAVAILABLE,UNSUPPORTED}
  static class Failure extends Exception {final Problem reason;Failure(Problem reason){this.reason=reason;}}
  static class Batch {String estimate=""; String diagnostics="今日步数 · 云端未返回日报"; boolean partial; List<JSONObject> rows=List.of();}
  static class Ticket {String browser="synthetic";long expires=Long.MAX_VALUE;}
  MiCloud(MiHttp h){}
  Ticket open(){worker=Thread.currentThread();opens++;return new Ticket();}
  String poll(Ticket ticket,Runnable connected)throws Exception{
    CountDownLatch done=closed;
    try{
      polls++;
      entered.countDown();
      if(!handshake.await(4,TimeUnit.SECONDS))throw new AssertionError("handshake blocked");
      if(failBeforeConnect)throw new java.io.IOException();
      connected.run();
      if(failAtPoll)throw new Failure(Problem.DENIED);
      if(pendingOnce&&polls==1)return null;
      if(!approved.await(5,TimeUnit.SECONDS))throw new AssertionError("browser never confirmed");
      return "synthetic";
    }finally{done.countDown();}
  }
  String connect(String account)throws Exception{
    connects++;
    if(failure!=null)throw new Failure(failure);
    if(!"synthetic".equals(account)&&!"stored".equals(account))throw new AssertionError();
    return "stored";
  }
  Batch fetch(long now)throws Exception{
    fetches++;
    if(started!=null){
      started.countDown();
      // Simulate a slow response arriving even after cancellation.
      while(true)try{if(!release.await(8,TimeUnit.SECONDS))throw new AssertionError("blocked");break;}
      catch(InterruptedException ignored){}
    }
    Batch b=new Batch();
    if(!empty)b.rows=List.of(new JSONObject().put("kind","activity").put("at",now));
    return b;
  }
}
public class MiSyncTest {
  static final Context c=new Context();
  static final SharedPreferences p=Vault.p;
  static int cases;
  static void ok(boolean v,String label){if(!v)throw new AssertionError(label);}
  static void pass(String name){System.out.println("PASS "+(++cases)+" "+name);}
  static void reset()throws Exception{
    MiSync.forget(c);
    p.all.clear();
    p.edit().putString("device","synthetic-device").apply();
    XiaomiSource.connected=true;
    MiCloud.failure=null;
    MiCloud.empty=false;
    MiCloud.worker=null;
    MiCloud.entered=new CountDownLatch(1);
    MiCloud.handshake=new CountDownLatch(0);
    MiCloud.approved=new CountDownLatch(1);
    MiCloud.closed=new CountDownLatch(1);
    MiCloud.failBeforeConnect=MiCloud.failAtPoll=MiCloud.pendingOnce=false;
    MiCloud.started=null; MiCloud.release=null;
    MiCloud.polls=MiCloud.opens=MiCloud.connects=MiCloud.fetches=Vault.reads=Vault.saves=SenseService.clears=0;
    Field guard=MiSync.class.getDeclaredField("lastOpen");
    guard.setAccessible(true);
    guard.setLong(null,0);
  }
  static void login()throws Exception{
    boolean[] listening={false};
    MiSync.start(c,url->{
      ok(url.equals("synthetic"),"browser");
      listening[0]=MiCloud.polls>0;
      MiCloud.approved.countDown();
    });
    long end=System.nanoTime()+TimeUnit.SECONDS.toNanos(8);
    while(MiSync.signingIn()&&System.nanoTime()<end)Thread.sleep(5);
    ok(!MiSync.signingIn()&&MiCloud.opens==1,"login completion");
    ok(listening[0],"browser opened before the first confirmation poll");
  }
  static void original(){
    ok(!MiSync.enabled(c)&&XiaomiSource.connected&&Vault.saves==0&&SenseService.clears==0,"source retained");
  }
  static void block(){MiCloud.started=new CountDownLatch(1);MiCloud.release=new CountDownLatch(1);}
  static void awaitFinish()throws Exception{
    long end=System.nanoTime()+TimeUnit.SECONDS.toNanos(5);
    while(MiSync.signingIn()&&System.nanoTime()<end)Thread.sleep(5);
    ok(!MiSync.signingIn()&&MiCloud.closed.await(2,TimeUnit.SECONDS),"poller leaked");
    ok(MiCloud.polls==1&&MiCloud.opens==1&&MiCloud.connects==0,"unexpected second poll or login");
    original();
  }
  public static void main(String[] args)throws Exception{
    reset();
    login();
    ok(MiSync.authorized(c)&&!XiaomiSource.connected&&Vault.saves==1&&SenseService.clears==1,"source replacement");
    pass("authorization with records replaces file");
    String update="上次上传至小手机";
    var samples=new org.json.JSONArray().put(new JSONObject().put("source","phone")).put(new JSONObject().put("source","ble"));
    MiSync.acknowledge(c,samples);
    ok(!MiSync.status(c).contains(update),"irrelevant receipt");
    samples.put(new JSONObject().put("source","xiaomi"));
    MiSync.acknowledge(c,samples);
    ok(MiSync.status(c).contains(update),"xiaomi receipt");
    ok(MiSync.status(c).contains("今日步数 · 云端未返回日报"),"read diagnosis");
    ok(MiSync.status(c).contains("步数未包含 · 主睡眠未包含"),"body only receipt");
    samples.put(new JSONObject().put("source","xiaomi").put("data",new JSONObject().put("steps",0)));
    samples.put(new JSONObject().put("source","xiaomi").put("data",new JSONObject().put("napMinutes",30)));
    MiSync.acknowledge(c,samples);
    ok(MiSync.status(c).contains("步数已包含 · 主睡眠未包含"),"zero steps and nap");
    samples.put(new JSONObject().put("source","xiaomi").put("data",new JSONObject().put("sleepMinutes",360)));
    MiSync.acknowledge(c,samples);
    ok(MiSync.status(c).contains("步数已包含 · 主睡眠已包含"),"separate samples");
    pass("upload indicator requires a Xiaomi sample");
    var one=MiSync.collect(c);
    var two=MiSync.collect(c);
    ok(one.size()==1&&two.size()==1&&MiCloud.fetches==1&&Vault.reads==0,"preview reuse");
    MiSync.start(c,u->{throw new AssertionError();});
    ok(!MiSync.signingIn()&&MiCloud.opens==1,"second login");
    pass("cooldown reuses preview without another fetch or sign-in");
    p.edit().remove("mi.next").apply();
    ok(MiSync.collect(c).size()==1&&MiSync.collect(c).size()==1&&MiCloud.fetches==2&&Vault.reads==1,"next fetch");
    pass("one background fetch after cooldown");
    p.edit().remove("mi.next").putString("queue","synthetic").apply();
    block();
    FutureTask<List<JSONObject>> task=new FutureTask<>(()->MiSync.collect(c));
    new Thread(task).start();
    ok(MiCloud.started.await(5,TimeUnit.SECONDS),"read start");
    ok(MiSync.collect(c).isEmpty()&&MiCloud.fetches==3,"concurrent read");
    pass("no duplicate concurrent read");
    MiSync.forget(c);
    MiCloud.release.countDown();
    ok(task.get(5,TimeUnit.SECONDS).isEmpty(),"orphaned response");
    ok(!MiSync.enabled(c)&&!p.contains("queue")&&!p.contains("mi.next")&&!p.contains("mi.info"),"cleared");
    ok(MiSync.collect(c).isEmpty()&&Vault.reads==2&&MiCloud.connects==3&&MiCloud.fetches==3,"no stale access");
    pass("disconnect clears local state and ignores late fetch");
    MiSync.acknowledge(c,samples);
    ok(!MiSync.status(c).contains(update),"late receipt");
    p.edit().putString("mi.account.v1","stored").apply();
    ok(!MiSync.status(c).contains(update),"indicator remained after resetting the source");
    pass("disconnect clears upload indicator and rejects late receipts");
    reset();
    MiCloud.empty=true;
    login();
    original();
    ok(MiCloud.fetches==1,"empty fetch");
    pass("empty batch preserves file");
    reset();
    p.edit().putString("mi.account.v1","existing").apply();
    XiaomiSource.connected=false;
    MiCloud.empty=true;
    login();
    ok(MiSync.authorized(c)&&"existing".equals(p.getString("mi.account.v1",""))
        &&Vault.saves==0&&SenseService.clears==0&&p.contains("device"),"reconnect discarded original");
    pass("empty browser reauthorization keeps the connected account and pairing");
    reset();
    MiCloud.failure=MiCloud.Problem.DENIED;
    login();
    original();
    ok(MiCloud.fetches==0&&MiCloud.connects==1,"refused");
    pass("failed authorization preserves file");
    String reason=MiSync.status(c);
    MiSync.start(c,u->{throw new AssertionError();});
    ok(!MiSync.signingIn()&&MiCloud.opens==1&&reason.equals(MiSync.status(c)),"cooldown hid login failure");
    ok(MiSync.retrySeconds()>0&&MiSync.retrySeconds()<=10,"missing countdown");
    Field timer=MiSync.class.getDeclaredField("lastOpen");
    timer.setAccessible(true);
    timer.setLong(null,System.nanoTime()-TimeUnit.SECONDS.toNanos(11));
    ok(MiSync.retrySeconds()==0&&reason.equals(MiSync.status(c)),"retry did not re-enable");
    pass("retry keeps the original error and does not issue another link");
    reset();
    block();
    MiSync.start(c,u->MiCloud.approved.countDown());
    ok(MiCloud.started.await(7,TimeUnit.SECONDS),"authorization fetch started");
    MiSync.cancel();
    MiCloud.release.countDown();
    MiCloud.worker.join(4000);
    ok(!MiCloud.worker.isAlive()&&!MiSync.signingIn(),"worker closed");
    original();
    pass("canceled login rejects late success and preserves file");
    reset();
    p.edit().putString("mi.account.v1","stored").apply();
    MiCloud.failure=MiCloud.Problem.EXPIRED;
    ok(MiSync.collect(c).isEmpty()&&!MiSync.authorized(c)&&MiSync.enabled(c),"expired account");
    p.edit().remove("mi.next").apply();
    ok(MiSync.collect(c).isEmpty()&&MiCloud.connects==1,"no silent reauthorization");
    pass("expired account stops polling until user approves login");
    reset();
    p.edit().putString("mi.account.v1","stored").apply();
    MiCloud.failure=MiCloud.Problem.LIMITED;
    long before=System.currentTimeMillis();
    ok(MiSync.collect(c).isEmpty()&&MiSync.authorized(c),"limited session preserved");
    ok(p.getLong("mi.next",0)-before>=1800000L,"rate-limit delay");
    ok(MiSync.collect(c).isEmpty()&&MiCloud.connects==1,"retry throttled");
    pass("rate limit backs off and keeps the account");
    reset();
    p.edit().remove("device").apply();
    MiSync.start(c,u->{});
    ok(!MiSync.signingIn()&&MiCloud.opens==0,"unpaired");
    pass("unpaired device cannot initiate authorization");
    reset();
    java.util.concurrent.atomic.AtomicInteger shown=new java.util.concurrent.atomic.AtomicInteger();
    MiCloud.handshake=new CountDownLatch(1);
    MiSync.start(c,url->shown.incrementAndGet());
    ok(MiCloud.entered.await(3,TimeUnit.SECONDS),"poll did not start");
    MiSync.cancel();
    MiCloud.handshake.countDown();
    MiCloud.worker.join(3000);
    awaitFinish();
    ok(shown.get()==0,"stale login page launched");
    pass("cancel before connection never opens a stale browser");
    reset();
    MiCloud.failBeforeConnect=true;
    MiSync.start(c,url->shown.incrementAndGet());
    awaitFinish();
    ok(shown.get()==0&&MiSync.status(c).contains("网络"),"failed connection launched browser");
    pass("poll network error prevents launch");
    reset();
    MiCloud.failAtPoll=true;
    MiSync.start(c,url->shown.incrementAndGet());
    awaitFinish();
    ok(shown.get()==0&&MiSync.status(c).contains("未完成"),"immediate refusal hidden");
    pass("immediate refusal ends the attempt and preserves file");
    reset();
    MiSync.start(c,url->{shown.incrementAndGet();throw new ActivityNotFoundException();});
    awaitFinish();
    ok(shown.get()==1&&MiSync.status(c).contains("未找到浏览器"),"launch failure hidden");
    pass("browser failure closes pending poll");
    reset();
    CountDownLatch shownOnce=new CountDownLatch(1);
    MiSync.start(c,url->shownOnce.countDown());
    ok(shownOnce.await(3,TimeUnit.SECONDS),"no browser");
    MiSync.cancel();
    MiCloud.worker.join(3000);
    awaitFinish();
    ok(MiSync.status(c).contains("已取消"),"cancel overwritten");
    pass("cancel in browser closes poll without replacing source");
    reset();
    MiCloud.pendingOnce=true;
    shown.set(0);
    MiSync.start(c,url->{shown.incrementAndGet();MiCloud.approved.countDown();});
    ok(MiCloud.entered.await(3,TimeUnit.SECONDS),"poll not started");
    MiCloud.worker.join(7000);
    ok(!MiCloud.worker.isAlive()&&MiSync.authorized(c)&&MiCloud.opens==1&&MiCloud.polls==2
            &&shown.get()==1&&MiCloud.connects==1,"pending confirmation reopened browser");
    pass("pending response reuses the same link and opens the browser once");
  }
}
