package app.snowphone.sense;

import android.Manifest;
import android.content.*;
import android.content.pm.PackageManager;
import android.hardware.*;
import android.location.*;
import android.os.*;
import org.json.JSONObject;
import java.util.*;
import java.util.concurrent.*;

/** Bound to a user-started foreground service. Holds no location history. */
final class Field implements LocationListener,SensorEventListener {
    private final Context c;
    private final SensorManager sensors;
    private final LocationManager positions;
    private final Runnable changed;
    private Location latest,reported,candidate,described;
    private String place="";
    private int baseline=-1,total,startedDay;
    private long sampleAt;
    private boolean closed;

    Field(Context c,Runnable changed){
        this.c=c; this.changed=changed;
        sensors=c.getSystemService(SensorManager.class);
        positions=c.getSystemService(LocationManager.class);
    }
    static boolean allow(Context c,String name) {
        return c.checkSelfPermission(name)==PackageManager.PERMISSION_GRANTED;
    }
    static boolean location(Context c) {
        return Vault.prefs(c).getBoolean("useLocation",false)&&allow(c,Manifest.permission.ACCESS_FINE_LOCATION);
    }
    static boolean steps(Context c) {
        return Vault.prefs(c).getBoolean("useSteps",false)&&allow(c,Manifest.permission.ACTIVITY_RECOGNITION);
    }
    void start(){
        if(steps(c)&&sensors!=null){
            Sensor counter=sensors.getDefaultSensor(Sensor.TYPE_STEP_COUNTER);
            if(counter!=null)sensors.registerListener(this,counter,SensorManager.SENSOR_DELAY_NORMAL);
        }
        if(location(c)&&positions!=null){
            for(String provider:new String[]{LocationManager.NETWORK_PROVIDER,LocationManager.GPS_PROVIDER}){
                try{
                    positions.requestLocationUpdates(provider,90000,0,this,Looper.getMainLooper());
                }catch(RuntimeException ignored){}
            }
        }
    }
    synchronized void close(){
        closed=true;
        if(positions!=null)try{positions.removeUpdates(this);}catch(SecurityException ignored){}
        if(sensors!=null)sensors.unregisterListener(this);
        latest=reported=candidate=described=null;
        place="";
        notifyAll();
    }
    @Override public synchronized void onSensorChanged(SensorEvent event){
        if(closed || !steps(c) || event.values.length==0)return;
        int count=(int)event.values[0];
        Calendar day=Calendar.getInstance();
        int key=day.get(Calendar.YEAR)*1000+day.get(Calendar.DAY_OF_YEAR);
        if(startedDay!=key || baseline<0 || count<baseline){
            startedDay=key; baseline=count;
        }
        total=count-baseline;
        sampleAt=System.currentTimeMillis();
    }
    @Override public void onAccuracyChanged(Sensor sensor,int accuracy){}
    synchronized JSONObject activity(long now) throws Exception {
        if(!steps(c)||!Rules.fresh(sampleAt,now)||total<=0||total>200000)return null;
        return new JSONObject().put("kind","activity").put("source","phone").put("at",sampleAt)
            .put("data",new JSONObject().put("steps",total));
    }
    private static long age(Location p) {return (SystemClock.elapsedRealtimeNanos()-p.getElapsedRealtimeNanos())/1_000_000L;}
    @Override public synchronized void onLocationChanged(Location p){
        if(closed||!location(c)||!Rules.qualifies(p.getAccuracy(),age(p))||
            !Rules.fresh(p.getTime(),System.currentTimeMillis())||(latest!=null&&latest.getTime()>=p.getTime()))return;
        latest=new Location(p); notifyAll();
        if(reported==null){
            reported=latest;  changed.run();
            return;
        }
        if(p.distanceTo(reported)<180 || moving(p)){candidate=null;return;}
        if(candidate==null||candidate.distanceTo(p)>95||age(candidate)>900_000){
            candidate=latest;return;
        }
        if(Rules.arrived(p.distanceTo(reported),p.distanceTo(candidate),p.getTime()-candidate.getTime(),moving(p))){
            reported=latest; candidate=null; changed.run();
        }
    }
    @Override public void onProviderEnabled(String provider){}
    @Override public void onProviderDisabled(String provider){}
    @Override public void onStatusChanged(String provider,int status,Bundle extras){}
    private static boolean moving(Location p){return p.hasSpeed()&&p.getSpeed()>1.2f;}

    // A reading predating a live query stays historical. Give providers a bounded chance to replace it.
    private synchronized Location current(boolean live,boolean arrival) throws InterruptedException {
        if(closed||!location(c)||positions==null)return null;
        if(live){
            long requested=System.currentTimeMillis();
            long deadline=SystemClock.elapsedRealtime()+5500;
            LocationListener query=new LocationListener(){
                @Override public void onLocationChanged(Location p){Field.this.onLocationChanged(p);}
                @Override public void onProviderEnabled(String p){}
                @Override public void onProviderDisabled(String p){}
                @Override public void onStatusChanged(String p,int s,Bundle v){}
            };
            try{
                for(String provider:new String[]{LocationManager.NETWORK_PROVIDER,LocationManager.GPS_PROVIDER})
                    try{positions.requestSingleUpdate(provider,query,Looper.getMainLooper());}catch(RuntimeException ignored){}
                while(!closed&&(latest==null||!Rules.liveFix(latest.getTime(),requested))){
                    long left=deadline-SystemClock.elapsedRealtime();
                    if(left<=0)break;
                    wait(left);
                }
                if(latest==null||!Rules.liveFix(latest.getTime(),requested))return null;
            }finally{positions.removeUpdates(query);}
        }
        // A delayed arrival task must not resolve a subsequent unconfirmed location.
        Location p=arrival?reported:latest;
        if(closed||p==null||!location(c)||!Rules.qualifies(p.getAccuracy(),age(p)))return null;
        return new Location(p);
    }
    synchronized Location homePoint(){
        if(closed||latest==null||!location(c)||positions==null||!positions.isLocationEnabled())return null;
        long elapsed=age(latest),wall=System.currentTimeMillis()-latest.getTime();
        if(!Rules.canSetHome(latest.getAccuracy(),elapsed,moving(latest))||
           !Rules.canSetHome(latest.getAccuracy(),wall,moving(latest)))return null;
        return new Location(latest);
    }
    static String describe(Context c,Location p){
        if(!Geocoder.isPresent())return "";
        try{
            List<Address> addresses=new Geocoder(c,Locale.getDefault()).getFromLocation(p.getLatitude(),p.getLongitude(),1);
            if(addresses==null||addresses.isEmpty())return "";
            Address address=addresses.get(0);
            LinkedHashSet<String> pieces=new LinkedHashSet<>();
            for(String s:new String[]{address.getAdminArea(),address.getLocality(),address.getSubLocality(),address.getThoroughfare()}){
                if(s!=null&&!s.isEmpty()&&s.length()<=40)pieces.add(s);
            }
            String place=String.join(" ",pieces);
            return place.length()>120?"":place;
        }catch(Exception ex){return "";}
    }
    private String resolve(Location p,ExecutorService geocoder) throws InterruptedException {
        synchronized(this){
            if(closed||!location(c))return "";
            if(described!=null&&Rules.reusePlace(p.distanceTo(described),described.getAccuracy(),
                    p.getAccuracy(),p.getTime()-described.getTime(),moving(p)))return place;
        }
        Future<String> reverse=geocoder.submit(()->describe(c,p));
        String result;
        try{result=reverse.get(1800,TimeUnit.MILLISECONDS);}
        catch(ExecutionException|TimeoutException fail){reverse.cancel(true);return "";}
        synchronized(this){
            if(!closed&&!result.isEmpty()&&!moving(p)&&(described==null||p.getTime()>described.getTime())){
                described=p;
                place=result;
            }
        }
        return result;
    }
    JSONObject fix(boolean live,boolean arrival,ExecutorService geocoder) throws Exception {
        Location p=current(live,arrival);
        if(p==null)return null;
        JSONObject data=Api.fix(p.getLatitude(),p.getLongitude(),p.getAccuracy(),p.getTime(),live||arrival,
            p.hasSpeed()?moving(p):null,()->resolve(p,geocoder));
        return location(c)?data:null;
    }
}
