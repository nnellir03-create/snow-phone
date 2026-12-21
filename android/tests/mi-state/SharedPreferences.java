package android.content;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
public class SharedPreferences {
  public final Map<String,Object> all=new ConcurrentHashMap<>();
  public boolean contains(String k){return all.containsKey(k);}
  public String getString(String k,String d){return (String)all.getOrDefault(k,d);}
  public boolean getBoolean(String k,boolean d){return (boolean)all.getOrDefault(k,d);}
  public long getLong(String k,long d){return (long)all.getOrDefault(k,d);}
  public Editor edit(){return new Editor();}
  public class Editor {
    final Map<String,Object> changes=new HashMap<>();
    public Editor putLong(String k,long v){changes.put(k,v);return this;}
    public Editor putBoolean(String k,boolean v){changes.put(k,v);return this;}
    public Editor putString(String k,String v){changes.put(k,v);return this;}
    public Editor remove(String k){changes.put(k,null);return this;}
    public void apply(){changes.forEach((k,v)->{if(v==null)all.remove(k);else all.put(k,v);});}
  }
}
