package app.snowphone.sense;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.bluetooth.*;
import android.bluetooth.le.*;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.widget.ArrayAdapter;
import android.widget.Toast;

import java.util.*;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

final class Heart {
    static final UUID SERVICE = UUID.fromString("0000180d-0000-1000-8000-00805f9b34fb");
    static final UUID PULSE = UUID.fromString("00002a37-0000-1000-8000-00805f9b34fb");
    static final UUID CCC = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    static boolean allowed(Context c) {
        return Build.VERSION.SDK_INT>=31 ?
                c.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT)==PackageManager.PERMISSION_GRANTED &&
                c.checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN)==PackageManager.PERMISSION_GRANTED :
                c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED;
    }
    static BluetoothAdapter adapter(Context c) {
        BluetoothManager m=c.getSystemService(BluetoothManager.class);
        if (m==null || !allowed(c)) return null;
        BluetoothAdapter a=m.getAdapter();
        return a!=null && a.isEnabled()?a:null;
    }

    static void choose(Activity a, Runnable selected) {
        BluetoothAdapter adapter=adapter(a);
        BluetoothLeScanner scanner=adapter==null?null:adapter.getBluetoothLeScanner();
        if(scanner==null) {
            Toast.makeText(a,"请打开蓝牙，并允许访问附近设备",Toast.LENGTH_LONG).show();
            return;
        }
        ArrayList<String> addresses=new ArrayList<>();
        ArrayAdapter<String> entries=new ArrayAdapter<>(a,android.R.layout.simple_list_item_1);
        AlertDialog box = new AlertDialog.Builder(a).setTitle("请在手环上开启心率广播")
                .setAdapter(entries,(dialog,index)->{
                    Vault.prefs(a).edit().putString("band",addresses.get(index)).apply();
                    selected.run();
                })
                .setNeutralButton("取消",null)
                .setNegativeButton("清除选择",(d,i)->{Vault.prefs(a).edit().remove("band").apply();selected.run();})
                .create();
        ScanCallback callback = new ScanCallback(){
            @Override public void onScanResult(int type,ScanResult item){
                if(!box.isShowing()|| !allowed(a))return;
                BluetoothDevice device=item.getDevice();
                String addr=device.getAddress();
                if(addresses.contains(addr) || addresses.size()>=40)return;
                String name=device.getName();
                addresses.add(addr);
                entries.add((name==null?"心率设备":name)+"  ·  "+addr.substring(12));
                box.setTitle("选择自己的心率设备");
            }
            @Override public void onScanFailed(int error) {
                box.setTitle("扫描失败，稍后再试");
            }
        };
        Runnable end=()->{
            try{scanner.stopScan(callback);}catch(RuntimeException ignored){}
            if(box.isShowing() && addresses.isEmpty())box.setTitle("未发现心率广播，请检查手环");
        };
        Handler main=new Handler(Looper.getMainLooper());
        box.setOnDismissListener(d->{main.removeCallbacks(end);end.run();});
        box.show();
        ScanFilter f=new ScanFilter.Builder().setServiceUuid(new ParcelUuid(SERVICE)).build();
        scanner.startScan(Collections.singletonList(f),new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(),callback);
        main.postDelayed(end,12000);
    }

    // Each request has its own connection and deadline. No bond or hidden device search.
    static int read(Context c) throws InterruptedException {
        String mac=Vault.prefs(c).getString("band",null);
        if(mac==null || !allowed(c))return 0;
        CountDownLatch latch=new CountDownLatch(1);
        AtomicInteger observed=new AtomicInteger(0);
        BluetoothGatt connection=null;
        try {
            BluetoothAdapter a=adapter(c);
            if(a==null)return 0;
            connection=a.getRemoteDevice(mac).connectGatt(c,false,new BluetoothGattCallback(){
                @Override public void onConnectionStateChange(BluetoothGatt g,int status,int state){
                    try {
                        if(status!=0 || state==BluetoothProfile.STATE_DISCONNECTED)latch.countDown();
                        else if(state==BluetoothProfile.STATE_CONNECTED && !g.discoverServices())latch.countDown();
                    } catch(SecurityException ex) {latch.countDown();}
                }
                @Override public void onServicesDiscovered(BluetoothGatt g,int status){
                    try {
                        BluetoothGattService s=g.getService(SERVICE);
                        BluetoothGattCharacteristic item=s==null?null:s.getCharacteristic(PULSE);
                        BluetoothGattDescriptor descriptor=item==null?null:item.getDescriptor(CCC);
                        if(status!=0 || descriptor==null || !g.setCharacteristicNotification(item,true)){
                            latch.countDown(); return;
                        }
                        if(Build.VERSION.SDK_INT>=33){
                            if(g.writeDescriptor(descriptor,BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)!=0)latch.countDown();
                        }else{
                            descriptor.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
                            if(!g.writeDescriptor(descriptor))latch.countDown();
                        }
                    }catch(RuntimeException ex){latch.countDown();}
                }
                private void receive(BluetoothGattCharacteristic item,byte[] value){
                    if(!PULSE.equals(item.getUuid()))return;
                    int pulse=Rules.pulse(value);
                    if(pulse!=0){observed.compareAndSet(0,pulse);latch.countDown();}
                }
                @Override public void onCharacteristicChanged(BluetoothGatt g,BluetoothGattCharacteristic item){
                    receive(item,item.getValue());
                }
                @Override public void onCharacteristicChanged(BluetoothGatt g,BluetoothGattCharacteristic item,byte[] data){
                    receive(item,data);
                }
            },BluetoothDevice.TRANSPORT_LE);
            if(connection!=null)latch.await(9,TimeUnit.SECONDS);
            return observed.get();
        }catch(RuntimeException ex){return 0;}
        finally{
            if(connection!=null){
                try{connection.disconnect();}catch(RuntimeException ignored){}
                try{connection.close();}catch(RuntimeException ignored){}
            }
        }
    }
}
