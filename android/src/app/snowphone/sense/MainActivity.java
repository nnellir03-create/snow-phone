package app.snowphone.sense;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.hardware.*;
import android.os.*;
import android.provider.Settings;
import android.text.*;
import android.view.*;
import android.widget.*;
import java.util.*;
import org.json.*;

public final class MainActivity extends Activity {
    private static final int INK=0xff172f32,SECOND=0xff566b6d,ACCENT=0xff12635a,PAGE=0xffeff5f2,
            LIGHT=0xffdaf2e7,WHITE=0xffffffff,DANGER=0xff994536;
    private static final int LOC=1,STEPS=2,BLE=3,FILE=4,NOTIFY=5;
    private final Handler ui=new Handler(Looper.getMainLooper());
    private SharedPreferences pref;
    private LinearLayout column;
    private TextView status,time,summary,hr,cloud;
    private boolean drewCloud,drewLogin,drewExpired;
    private Button toggle,start,miLogin;
    private EditText code,address;
    private boolean busy;
    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    private GradientDrawable box(int color,int radius){
        GradientDrawable shape=new GradientDrawable();
        shape.setCornerRadius(dp(radius));shape.setColor(color);return shape;
    }
    private <T extends View> T add(LinearLayout parent,T v,int margin){
        LinearLayout.LayoutParams params=new LinearLayout.LayoutParams(-1,-2);
        params.topMargin=dp(margin);parent.addView(v,params);return v;
    }
    private LinearLayout stack(LinearLayout parent,int color){
        LinearLayout panel=new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);panel.setBackground(box(color,22));
        panel.setPadding(dp(20),dp(15),dp(20),dp(21));
        return add(parent,panel,15);
    }
    private TextView label(LinearLayout parent,String text,int size,int color,boolean bold){
        TextView v=new TextView(this);
        v.setText(text);v.setTextColor(color);v.setTextSize(size);v.setLineSpacing(0,1.15f);
        if(bold)v.setTypeface(Typeface.DEFAULT_BOLD);
        return add(parent,v,5);
    }
    private Button action(LinearLayout parent,String text,boolean primary,Runnable click){
        Button button=new Button(this);
        button.setText(text);button.setAllCaps(false);button.setTextSize(15);button.setTypeface(Typeface.DEFAULT_BOLD);
        button.setTextColor(primary?WHITE:ACCENT);
        button.setMinHeight(dp(48));
        button.setBackground(new android.graphics.drawable.RippleDrawable(
            android.content.res.ColorStateList.valueOf(0x25609588),box(primary?ACCENT:LIGHT,15),null));
        button.setOnClickListener(v->{
            if(!busy){
                if(MiSync.signingIn()){note("请先完成或取消小米登录");return;}
                click.run();
            }
        });
        return add(parent,button,12);
    }
    private EditText input(LinearLayout parent,String hint){
        EditText field=new EditText(this);field.setHint(hint);field.setTextSize(16);
        field.setSingleLine();field.setTextColor(INK);field.setHintTextColor(SECOND);
        field.setBackground(box(PAGE,12));field.setPadding(dp(14),dp(13),dp(14),dp(13));
        field.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        field.setSaveEnabled(false);
        return add(parent,field,10);
    }
    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);
        pref=Vault.prefs(this);
        if(SnapshotJob.enabled(this)&&SenseService.active==null)SenseService.status="健康摘要按系统调度同步";
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        getWindow().setStatusBarColor(PAGE);getWindow().setNavigationBarColor(PAGE);
        ScrollView view=new ScrollView(this);view.setBackgroundColor(PAGE);view.setFillViewport(true);
        view.setOnApplyWindowInsetsListener((v,insets)->{
            if(Build.VERSION.SDK_INT>=35){
                Insets b=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(b.left,b.top,b.right,b.bottom);
            }
            return insets;
        });
        column=new LinearLayout(this);column.setOrientation(LinearLayout.VERTICAL);
        column.setPadding(dp(18),dp(18),dp(18),dp(38));view.addView(column);
        setContentView(view);
        draw();
    }
    @Override protected void onResume(){super.onResume();refresh.run();}
    @Override protected void onPause(){ui.removeCallbacks(refresh);super.onPause();}
    private boolean paired(){return pref.contains("device");}
    private boolean running(){return SenseService.active!=null||SnapshotJob.enabled(this);}
    private final Runnable refresh=new Runnable(){
        @Override public void run(){
            boolean expired=MiSync.enabled(MainActivity.this)&&!MiSync.authorized(MainActivity.this);
            if(paired()!=isPairedUi||paired()&&(drewCloud!=MiSync.enabled(MainActivity.this)
                    ||drewLogin!=MiSync.signingIn()||drewExpired!=expired))draw();
            if(cloud!=null)cloud.setText(MiSync.status(MainActivity.this));
            updateLoginButton();
            boolean active=running();
            if(status!=null)status.setText(paired()?SenseService.status:"等待配对");
            if(time!=null){
                long last=SenseService.lastAt;
                time.setText(!paired()?"与网页版使用同一个 Snow Phone 账号":
                    last==0?"尚无本次同步时间":"上次连接  "+android.text.format.DateFormat.format("MM/dd  HH:mm",last));
            }
            if(toggle!=null)toggle.setText(active?"暂停感知":"开启后台感知");
            if(summary!=null)summary.setText(XiaomiSource.status(MainActivity.this));
            if(hr!=null)hr.setText(pref.contains("band")?"已选择尾号 "+tail()+" 的设备":"未选择心率设备");
            ui.postDelayed(this,1400);
        }
    };
    private String tail(){String a=pref.getString("band","");return a.substring(Math.max(0,a.length()-5));}
    private boolean isPairedUi;
    private void draw(){
        column.removeAllViews();toggle=null;summary=null;hr=null;cloud=null;start=null;miLogin=null;isPairedUi=paired();
        label(column,"SNOW  /  PHONE",12,ACCENT,true).setLetterSpacing(.15f);
        label(column,"现实感知",30,INK,true);
        LinearLayout top=stack(column,ACCENT);
        status=label(top,paired()?SenseService.status:"等待配对",21,WHITE,true);
        time=label(top,paired()?"手机采集  ·  云端摘要保留 24 小时":"与网页版使用同一个 Snow Phone 账号",13,LIGHT,false);
        if(!paired()){
            drawPair();return;
        }
        label(top,pref.getString("origin",""),13,LIGHT,false);
        if(!running()&&pref.contains("queue"))SenseService.clearLocal(this);
        toggle=action(top,running()?"暂停感知":"开启后台感知",false,()->{if(running())stop();else begin();});
        action(column,"立即同步一次",true,()->{
            if(SenseService.active!=null){
                startService(new Intent(this,SenseService.class).setAction(SenseService.UPDATE));
                note("已请求同步");
            }else once();
        });
        label(column,"后台感知开启后，约每 15 分钟同步一次。位置到达和角色实时查询可单独更新。更换采集来源前请先暂停。",13,SECOND,false);

        drawHealth();

        LinearLayout band=stack(column,WHITE);
        label(band,"蓝牙心率",19,INK,true);
        hr=label(band,pref.contains("band")?"已选择尾号 "+tail()+" 的设备":"未选择心率设备",14,ACCENT,true);
        label(band,"打开手环上的心率广播，再选择自己的设备。角色请求新值时才会尝试读取。",14,SECOND,false);
        action(band,"选择心率设备",false,()->{
            if(!editable())return;
            if(Heart.allowed(this))scan();
            else requestPermissions(Build.VERSION.SDK_INT>=31?new String[]{Manifest.permission.BLUETOOTH_SCAN,Manifest.permission.BLUETOOTH_CONNECT}:
                new String[]{Manifest.permission.ACCESS_COARSE_LOCATION,Manifest.permission.ACCESS_FINE_LOCATION},BLE);
        });
        if(pref.contains("band"))action(band,"清除心率设备",false,()->{
            if(editable()){pref.edit().remove("band").apply();draw();}
        });

        LinearLayout sources=stack(column,WHITE);
        label(sources,"手机采集",19,INK,true);
        label(sources,"首次定位、到达新地点和角色请求位置时会发送精确定位点，地址服务可能接收坐标。定期更新天气只发送保留两位小数的经纬度。",14,SECOND,false);
        action(sources,Field.location(this)?"停用地点与天气":"允许地点与天气",false,()->{
            if(!editable())return;
            if(Field.location(this))source("useLocation",false);
            else requestPermissions(new String[]{Manifest.permission.ACCESS_COARSE_LOCATION,Manifest.permission.ACCESS_FINE_LOCATION},LOC);
        });
        label(sources,"手机计步从开启后开始，只在没有手环步数时补充。",14,SECOND,false);
        action(sources,Field.steps(this)?"停用手机计步":"允许手机计步",false,()->{
            if(!editable())return;
            if(Field.steps(this))source("useSteps",false);
            else requestPermissions(new String[]{Manifest.permission.ACTIVITY_RECOGNITION},STEPS);
        });
        LinearLayout home=stack(column,WHITE);
        label(home,"家的位置",19,INK,true);
        label(home,pref.contains("home")?"已在本机加密保存":"未设置 · 可选",14,ACCENT,true);
        label(home,"在家时开启地点与天气和后台感知，静止片刻后再设置。家的中心点只存本机，之后的精确定位会在能判断时附上在家或外出状态。",14,SECOND,false);
        action(home,"设这里为家",false,this::setHome);
        if(pref.contains("home"))action(home,"清除家的位置",false,()->work(
            ()->Vault.forgetHome(this),"已清除家的位置","清除失败，请重试"));
        LinearLayout privacy=stack(column,WHITE);
        label(privacy,"授权与隐私",19,INK,true);
        label(privacy,"数据摘要可由你授权的角色查询，使用的内容会提供给账号设置中的模型服务。聊天和已保存的 OB 记忆按原有规则保留。",14,SECOND,false);
        action(privacy,"清除本机待同步记录",false,()->{
            if(editable()){SenseService.clearLocal(this);note("本机待同步记录已清除");}
        });
        action(privacy,"解除设备配对",false,this::unpair).setTextColor(DANGER);
    }
    private void drawHealth(){
        drewCloud=MiSync.enabled(this);
        drewLogin=MiSync.signingIn();
        drewExpired=drewCloud&&!MiSync.authorized(this);
        LinearLayout fit=stack(column,WHITE);
        label(fit,"小米运动健康",19,INK,true);
        cloud=label(fit,MiSync.status(this),14,ACCENT,true);
        if(drewLogin){
            label(fit,"网页只需确认一次。若提示错误或过期，请在这里取消登录后重新连接。",14,SECOND,false);
            Button cancel=action(fit,"取消登录",false,()->{});
            cancel.setOnClickListener(v->{if(MiSync.signingIn())MiSync.cancel();draw();});
            return;
        }
        if(drewCloud){
            label(fit,"开启后台感知后约每 15 分钟同步一次。5 分钟内重复点击会复用刚读取的摘要。",14,SECOND,false);
            if(drewExpired)addLoginButton(fit);
            action(fit,"断开小米账号",false,()->{
                if(!editable())return;
                new AlertDialog.Builder(this).setTitle("断开小米账号？")
                    .setMessage("清除本机小米凭据和待传摘要。手环绑定及网页配对不受影响，云端原有摘要按原期限失效。")
                    .setNegativeButton("取消",null).setPositiveButton("断开",(d,w)->{
                        MiSync.forget(this);SenseService.clearLocal(this);draw();
                    }).show();
            }).setTextColor(DANGER);
            return;
        }
        label(fit,"通过浏览器授权，直接读取中国大陆小米账号的健康摘要。",14,SECOND,false);
        addLoginButton(fit);
        label(fit,"备用方式 · 本机文件",15,INK,true);
        summary=label(fit,XiaomiSource.status(this),14,SECOND,false);
        if(!XiaomiSource.status(this).equals("未连接")){
            label(fit,"已选择 state.json。小米云首次读到有效记录后才会替换文件来源。",13,SECOND,false);
            action(fit,"断开文件授权",false,()->{
                if(editable()){XiaomiSource.disconnect(this);SenseService.clearLocal(this);draw();}
            });
        }
        action(fit,"选择 state.json 文件",false,()->{
            if(!editable())return;
            try{startActivityForResult(XiaomiSource.choose(),FILE);}catch(ActivityNotFoundException e){note("未找到系统文件选择器");}
        });
    }
    private void addLoginButton(LinearLayout fit){
        miLogin=action(fit,"",true,this::login);
        updateLoginButton();
    }
    private void updateLoginButton(){
        if(miLogin==null)return;
        int wait=MiSync.retrySeconds();
        miLogin.setEnabled(wait==0);
        miLogin.setAlpha(wait==0?1f:.6f);
        String label=drewCloud?"重新连接小米":"连接小米运动健康";
        String text=wait==0?label:wait+" 秒后可重试";
        if(!text.contentEquals(miLogin.getText()))miLogin.setText(text);
    }
    private void login(){
        if(!editable())return;
        new AlertDialog.Builder(this).setTitle("连接小米运动健康")
            .setMessage("助手会打开小米账号网页，请核对网址为 account.xiaomi.com 或其子域名，再由本人确认。请勿分享登录链接。\n\n"
                +"这里使用非官方接口，可能触发账号验证或因接口变更失效。小米登录凭据的权限可能超出健康数据范围。助手只读取健康摘要，凭据加密保存在手机上，不发给小手机服务器。\n\n"
                +"首次连接会试读最近 24 小时的身体、睡眠和运动记录。成功后替换原文件授权。点击同步或开启后台感知时，摘要将发送到配对服务，供已授权的角色使用。")
            .setNegativeButton("取消",null).setPositiveButton("在浏览器中确认",(d,w)->{
                if(!paired()||!editable())return;
                MiSync.start(this,this::showConsentPage);
                draw();
            }).show();
    }
    private void showConsentPage(String url) throws Exception {
        java.util.concurrent.FutureTask<Void> launch=new java.util.concurrent.FutureTask<>(()->{
            if(isFinishing()||isDestroyed()||!paired()||!MiSync.signingIn())throw new IllegalStateException();
            Intent intent=new Intent(Intent.ACTION_VIEW,android.net.Uri.parse(url));
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            intent.addFlags(Intent.FLAG_ACTIVITY_NO_HISTORY|Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS);
            startActivity(intent);
            return null;
        });
        ui.post(launch);
        try{launch.get(10,java.util.concurrent.TimeUnit.SECONDS);}
        catch(java.util.concurrent.ExecutionException failed){
            if(failed.getCause() instanceof ActivityNotFoundException)throw new ActivityNotFoundException();
            throw new IllegalStateException();
        }finally{launch.cancel(false);}
    }
    private void drawPair(){
        LinearLayout form=stack(column,WHITE);
        label(form,"连接网页版",20,INK,true);
        label(form,"在网页版的现实感知设置中生成配对码。在这里核对服务地址，再输入 16 位配对码。",14,SECOND,false);
        address=input(form,"https://…");
        address.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_URI);
        address.setText(Api.DEFAULT);
        code=input(form,"16 位配对码");
        code.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        code.setTypeface(Typeface.MONOSPACE);
        start=action(form,"配对这台手机",true,this::pair);
        label(column,"配对后按需授权健康摘要、心率和位置。小米登录凭据留在手机端。仅使用可信的 HTTPS 服务地址。",14,SECOND,false);
    }
    private void pair(){
        String base,pin;
        try{
            base=Rules.origin(address.getText().toString());
            pin=Rules.code(code.getText().toString());
        }catch(IllegalArgumentException e){note("请检查 HTTPS 服务地址和配对码");return;}
        Runnable execute=()->{
            code.setText("");
            work(()->{
                JSONObject reply=new Api(base,null).post("pair",new JSONObject().put("code",pin));
                String token=reply.getString("token");
                if(!token.matches("[A-Za-z0-9_-]{43}"))throw new java.io.IOException();
                Vault.save(this,"device",new JSONObject().put("origin",base).put("token",token).toString());
                pref.edit().putString("origin",base).apply();
                SenseService.status="已配对 · 等待开启";
            },"配对成功","配对失败，请检查网络并生成新配对码");
        };
        if(base.equals(Api.DEFAULT))execute.run();
        else new AlertDialog.Builder(this).setTitle("使用自定义服务？").setMessage("采集的摘要将发往 "+base)
            .setNegativeButton("取消",null).setPositiveButton("信任并配对",(d,w)->execute.run()).show();
    }
    private void setHome(){
        if(!Field.location(this)||SenseService.active==null){
            note("请先允许地点与天气并开启后台感知");
            return;
        }
        new AlertDialog.Builder(this).setTitle("将这里设为家？")
            .setMessage("仅使用最近 90 秒内、误差不超过 40 米的定位。确认后替换此前设置，不会额外上传位置。")
            .setNegativeButton("取消",null).setPositiveButton("确认设置",(d,w)->work(
                ()->Vault.saveHome(this),"已在本机设置家的位置","设置失败，请重试")).show();
    }
    private void unpair(){
        if(!editable())return;
        new AlertDialog.Builder(this).setTitle("解除设备配对？")
           .setMessage("解除后停止同步并清除本机配对、小米凭据、家的位置和文件授权。已有聊天和 OB 记忆仍会保留。")
           .setNegativeButton("取消",null).setPositiveButton("解除配对",(d,w)->work(()->{
               try{Vault.device(this).post("unpair",new JSONObject());}
               catch(Api.Status ex){if(ex.code!=401)throw ex;}
               Vault.clear(this);SenseService.lastAt=0;SenseService.status="已暂停";
           },"已解除配对","网络或配对异常，请在网页版撤销设备后重试")).show();
    }
    private void once(){
        work(()->{
            SnapshotJob.once(this,new java.util.concurrent.atomic.AtomicBoolean(true));
        },"摘要已同步","请检查网络或配对状态");
    }
    private void stop(){
        MiSync.cancel();
        SnapshotJob.end(this);
        stopService(new Intent(this,SenseService.class));
        SenseService.clearLocal(this);
        SenseService.status="已暂停";
    }
    private boolean editable(){if(!running())return true;note("请先暂停感知，再修改设置");return false;}
    private void note(String message){Toast.makeText(this,message,Toast.LENGTH_LONG).show();}
    private void begin(){
        if(!Field.steps(this)&&!Field.location(this)&&!(Heart.allowed(this)&&pref.contains("band"))){
            if(XiaomiSource.authorized(this)){
                if(SnapshotJob.begin(this))once();else note("系统未能安排后台任务，请稍后再试");
            } else note("请先连接健康摘要或开启一项手机采集");
            return;
        }
        if(Build.VERSION.SDK_INT>=33&&!Field.allow(this,Manifest.permission.POST_NOTIFICATIONS))
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},NOTIFY);
        else launch();
    }
    private void launch(){
        if(!Field.steps(this)&&!Field.location(this)&&!(Heart.allowed(this)&&pref.contains("band"))){
            note("请先开启手机计步、地点与天气或连接蓝牙心率设备");return;
        }
        try{startForegroundService(new Intent(this,SenseService.class));}
        catch(RuntimeException e){note("系统未允许后台运行，请检查应用权限");}
    }
    private void scan(){try{Heart.choose(this,this::draw);}catch(RuntimeException e){note("请检查蓝牙状态和权限");}}
    private void source(String channel,boolean enabled){
        pref.edit().putBoolean(channel,enabled).apply();
        if(!enabled)SenseService.clearLocal(this);
        draw();
    }
    @Override public void onRequestPermissionsResult(int id,String[] names,int[] grants){
        super.onRequestPermissionsResult(id,names,grants);
        if(!paired())return;
        if(id==NOTIFY)launch();
        else if(id==STEPS&&Field.allow(this,Manifest.permission.ACTIVITY_RECOGNITION))source("useSteps",true);
        else if(id==LOC&&Field.allow(this,Manifest.permission.ACCESS_FINE_LOCATION))source("useLocation",true);
        else if(id==BLE&&Heart.allowed(this))scan();
        else note("未获授权，相关采集保持关闭");
    }
    @Override protected void onActivityResult(int id,int result,Intent data){
        super.onActivityResult(id,result,data);
        if(id==FILE&&result==RESULT_OK&&paired()&&!running()&&!MiSync.enabled(this)&&!MiSync.signingIn()){
            work(()->{XiaomiSource.connect(this,data);SenseService.clearLocal(this);},"已连接健康摘要","无法连接文件");
        }
    }
    interface Task{void run() throws Exception;}
    private void work(Task task,String success,String failure){
        busy=true;
        if(start!=null)start.setText("正在连接…");
        new Thread(()->{
            String message;
            try{task.run();message=success;}
            catch(Api.Status e){
                if(e.code==401&&paired()){
                    SnapshotJob.end(this);Vault.clear(this);SenseService.lastAt=0;
                    message="配对已失效，请重新配对";
                }else message=failure;
            }
            catch(IllegalArgumentException e){message=e.getMessage()!=null&&e.getMessage().startsWith("暂无")?e.getMessage():failure;}
            catch(Exception e){message=failure;}
            String feedback=message;
            ui.post(()->{busy=false;if(!isDestroyed()){draw();note(feedback);}});
        }).start();
    }
}
