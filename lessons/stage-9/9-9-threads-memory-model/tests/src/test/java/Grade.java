import static org.junit.jupiter.api.Assertions.*;
import java.util.*;
import java.util.concurrent.*;
import java.lang.reflect.*;
import org.junit.jupiter.api.Test;
class GradeTest {
 static void eq(Object actual,Object expected){if(!Objects.equals(actual,expected))throw new AssertionError("发生了：值不符合并发契约\n期望："+expected+"\n实际："+actual);}
 static void ok(boolean actual){if(!actual)throw new AssertionError("发生了：布尔条件不成立\n期望：true\n实际：false");}
 static void requireSynchronizedIncrement() throws Exception { ok(Modifier.isSynchronized(Counter.class.getDeclaredMethod("increment").getModifiers())); }
 @Test void concurrentIncrementKeepsAllCounts() throws Exception { requireSynchronizedIncrement(); Counter c=new Counter(); try(var p=Executors.newFixedThreadPool(8)){var fs=new ArrayList<Future<?>>(); for(int i=0;i<8;i++) fs.add(p.submit(()->{for(int j=0;j<1000;j++)c.increment();})); for(var f:fs)f.get();} eq(8000,c.get()); }
 @Test void valueFieldIsVolatile() throws Exception { ok(Modifier.isVolatile(Counter.class.getDeclaredField("value").getModifiers())); }
 @Test void incrementIsSynchronized() throws Exception { requireSynchronizedIncrement(); }
 @Test void repeatedRunsAreStable() throws Exception { requireSynchronizedIncrement(); for(int k=0;k<5;k++){Counter c=new Counter();try(var p=Executors.newFixedThreadPool(4)){for(int i=0;i<4;i++)p.submit(()->{for(int j=0;j<500;j++)c.increment();});p.shutdown();ok(p.awaitTermination(2,TimeUnit.SECONDS));}eq(2000,c.get());} }
 @Test void sequentialReadReturnsLatestCount(){Counter c=new Counter();c.increment();c.increment();eq(2,c.get());}
}
