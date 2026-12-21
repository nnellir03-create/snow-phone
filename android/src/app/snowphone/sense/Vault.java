package app.snowphone.sense;

import android.content.Context;
import android.location.Location;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

final class Vault {
    private static final String ALIAS = "app.snowphone.sense.device";
    private static synchronized SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS,null);
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return gen.generateKey();
    }
    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("assistant",Context.MODE_PRIVATE); }
    private static String encode(byte[] bytes) { return Base64.encodeToString(bytes, Base64.NO_WRAP); }
    static void save(Context c, String name, String data) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE,key());
        cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
        String blob = encode(cipher.getIV()) + "." + encode(cipher.doFinal(data.getBytes(StandardCharsets.UTF_8)));
        if (!prefs(c).edit().putString(name,blob).commit()) throw new java.io.IOException();
    }
    static String read(Context c,String name) throws Exception {
        String data = prefs(c).getString(name,null);
        if (data==null) return null;
        int split = data.indexOf('.');
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(),new GCMParameterSpec(128,Base64.decode(data.substring(0,split),Base64.NO_WRAP)));
        cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
        return new String(cipher.doFinal(Base64.decode(data.substring(split+1),Base64.NO_WRAP)), StandardCharsets.UTF_8);
    }
    static synchronized void saveHome(Context c) throws Exception {
        SenseService service=SenseService.active;
        Location point=service==null?null:service.homePoint();
        if(point==null||!prefs(c).contains("device")||!Field.location(c))
            throw new IllegalArgumentException("暂无准确定位。请开启地点与天气及后台感知，静止片刻后再试");
        JSONObject reference=new JSONObject().put("lat",point.getLatitude()).put("lon",point.getLongitude())
            .put("accuracy",point.getAccuracy()).put("saved",System.currentTimeMillis());
        save(c,"home",reference.toString());
    }
    static synchronized void forgetHome(Context c) throws Exception {
        if(!prefs(c).edit().remove("home").commit())throw new java.io.IOException();
    }
    static synchronized Boolean home(Context c,JSONObject fix) {
        if(!Field.location(c)||!fix.optBoolean("resolve",false)||!prefs(c).contains("home"))return null;
        try{
            JSONObject reference=new JSONObject(read(c,"home"));
            float[] distance=new float[1];
            Location.distanceBetween(reference.getDouble("lat"),reference.getDouble("lon"),
                fix.getDouble("latitude"),fix.getDouble("longitude"),distance);
            return Rules.home(distance[0],(float)reference.getDouble("accuracy"),(float)fix.getDouble("accuracy"),
                fix.optBoolean("moving",false),fix.getLong("at"),reference.getLong("saved"));
        }catch(Exception ignored){return null;}
    }
    static synchronized void clear(Context c) {
        MiSync.forget(c);
        XiaomiSource.disconnect(c);
        prefs(c).edit().clear().commit();
        try {
            KeyStore store = KeyStore.getInstance("AndroidKeyStore");
            store.load(null);
            store.deleteEntry(ALIAS);
        } catch (Exception ignored) { }
    }
    static Api device(Context c) throws Exception {
        JSONObject credentials = new JSONObject(read(c,"device"));
        return new Api(credentials.getString("origin"),credentials.getString("token"));
    }
}
