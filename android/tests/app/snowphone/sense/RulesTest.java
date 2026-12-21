package app.snowphone.sense;

public final class RulesTest {
    private static int count;
    static void yes(boolean ok) {
        if(!ok)throw new AssertionError("check "+(count+1));
        count++;
    }
    static void bad(String url){
        try {Rules.origin(url);throw new AssertionError("invalid origin");}
        catch(IllegalArgumentException e){count++;}
    }
    public static void main(String[] args){
        yes("https://example.test".equals(Rules.origin("HTTPS://Example.test:443/")));
        yes("https://example.test:8443".equals(Rules.origin("https://example.test:8443")));
        bad("http://example.test");bad("https://login@example.test");bad("https://example.test/#other");
        bad("https://example.test?host=foo");bad("https://example.test/other");bad("https://example.test:70000");
        yes(Rules.code("0123-abcd 5678-9fef").equals("0123ABCD56789FEF"));
        yes(Rules.fresh(1,Rules.DAY));yes(!Rules.fresh(1,Rules.DAY+1));yes(!Rules.fresh(2,1));
        yes(Rules.pulse(new byte[]{0,81})==81);yes(Rules.pulse(new byte[]{0,(byte)170})==170);
        yes(Rules.pulse(new byte[]{1,105,0})==105);yes(Rules.pulse(new byte[]{1,65})==0);
        yes(Rules.pulse(new byte[]{4,70})==0);yes(Rules.pulse(new byte[]{6,70})==70);
        yes(Rules.pulse(new byte[]{1,66,1})==0);
        yes(!Rules.qualifies(400,0));yes(!Rules.qualifies(30,300000));yes(Rules.qualifies(35,12000));
        yes(!Rules.arrived(80,40,100000,false));yes(!Rules.arrived(350,40,100000,true));
        yes(!Rules.arrived(350,20,5000,false));yes(Rules.arrived(350,25,100000,false));
        yes(Rules.backoff(200)==300000);
        yes(!Rules.liveFix(99_000,100_000));
        yes(Rules.liveFix(100_000,100_000));
        yes(!Rules.retryPoll(401,0));
        yes(Rules.retryPoll(409,3));
        yes(!Rules.retryPoll(409,4));
        yes(Rules.reusePlace(22,20,20,89_000,false));
        yes(!Rules.reusePlace(36,20,20,89_000,false));
        yes(!Rules.reusePlace(22,20,20,89_000,true));
        yes(!Rules.reusePlace(22,20,20,Rules.SYNC,false));
        yes(!Rules.reusePlace(22,70,20,90_000,false));
        yes(!Rules.reusePlace(22,20,70,90_000,false));
        yes(!Rules.reusePlace(22,20,20,-1,false));
        yes(Rules.canSetHome(40,90_000,false));
        yes(!Rules.canSetHome(41,0,false));
        yes(!Rules.canSetHome(20,90_001,false));
        yes(!Rules.canSetHome(20,-1,false));
        yes(!Rules.canSetHome(20,100,true));
        yes(!Rules.canSetHome(Float.NaN,0,false));
        yes(Boolean.TRUE.equals(Rules.home(90,20,30,false,2,1)));
        yes(Rules.home(91,20,30,false,2,1)==null);
        yes(Rules.home(12,10,30,true,2,1)==null);
        yes(Rules.home(249,20,30,false,2,1)==null);
        yes(Boolean.FALSE.equals(Rules.home(250,20,30,false,2,1)));
        yes(Boolean.FALSE.equals(Rules.home(400,20,30,true,2,1)));
        yes(Rules.home(400,20,101,false,2,1)==null);
        yes(Rules.home(400,20,10,false,2,2)==null);
        yes(Rules.home(400,20,10,false,1,2)==null);
        yes(Rules.home(400,20,10,false,1,0)==null);
        yes(Rules.home(Float.NaN,20,10,false,2,1)==null);
        System.out.println("Android helper: "+count+" synthetic checks passed");
    }
}
