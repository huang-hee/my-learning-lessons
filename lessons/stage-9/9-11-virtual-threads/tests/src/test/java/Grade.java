import static org.junit.jupiter.api.Assertions.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import java.lang.reflect.*;
import org.junit.jupiter.api.Test;
class GradeTest {
 static void eq(Object actual,Object expected){if(!Objects.equals(actual,expected))throw new AssertionError("发生了：值不符合并发契约\n期望："+expected+"\n实际："+actual);}
 static void ok(boolean actual){if(!actual)throw new AssertionError("发生了：布尔条件不成立\n期望：true\n实际：false");}
 @Test void virtualModeRunsAll() throws Exception {eq(List.of("a","b","c"),VirtualTasks.run(List.of(()->"a",()->"b",()->"c"),true));}
 @Test void platformModeRuns() throws Exception {eq(List.of("平台"),VirtualTasks.run(List.of(()->"平台"),false));}
 @Test void virtualTaskIsVirtual() throws Exception {eq(List.of(true),VirtualTasks.run(List.of(()->Thread.currentThread().isVirtual()),true));}
 @Test void preservesInputOrderWithControlledTasks() throws Exception {var slowStarted=new CountDownLatch(1);var fastFinished=new CountDownLatch(1);var releaseSlow=new CountDownLatch(1);var result=new FutureTask<List<String>>(() -> VirtualTasks.run(List.of(() -> {slowStarted.countDown();releaseSlow.await();return "慢";},() -> {if(!slowStarted.await(1,TimeUnit.SECONDS))throw new IllegalStateException("slow task did not start");fastFinished.countDown();return "快";}),true));var caller=new Thread(result,"virtual-run-caller");caller.setDaemon(true);caller.start();ok(slowStarted.await(1,TimeUnit.SECONDS));ok(fastFinished.await(1,TimeUnit.SECONDS));releaseSlow.countDown();eq(List.of("慢","快"),result.get(2,TimeUnit.SECONDS));caller.join(1000);}
 @Test void interruptedInvokeAllRestoresInterruptFlag() throws Exception {var started=new CountDownLatch(1);var release=new CountDownLatch(1);var interrupted=new AtomicReference<Boolean>();var failure=new AtomicReference<Throwable>();var caller=new Thread(() -> {try {VirtualTasks.run(List.of(() -> {started.countDown();release.await();return "done";}),true);failure.set(new AssertionError("run should have been interrupted"));} catch (Throwable error) {failure.set(error);interrupted.set(Thread.currentThread().isInterrupted());}},"interrupting-caller");caller.start();ok(started.await(1,TimeUnit.SECONDS));caller.interrupt();caller.join(2000);release.countDown();ok(failure.get() instanceof InterruptedException);ok(Boolean.TRUE.equals(interrupted.get()));}
 @Test void emptyInputCompletes() throws Exception {eq(List.of(),VirtualTasks.run(List.of(),true));}
 @Test void java21VirtualApiExists() throws Exception {var m=Executors.class.getMethod("newVirtualThreadPerTaskExecutor");ok(ExecutorService.class.isAssignableFrom(m.getReturnType()));}
 @Test void failureKeepsOriginalCause() {var e=assertThrows(CompletionException.class,()->VirtualTasks.run(List.of(()->{throw new IllegalStateException("boom");}),true));eq("boom",e.getCause().getMessage());}
 @Test void platformModeCapsPlatformThreads() throws Exception {var names=VirtualTasks.run(java.util.stream.IntStream.range(0,100).mapToObj(i->(Callable<String>)()->Thread.currentThread().getName()).toList(),false);ok(names.stream().distinct().count()<=32);}
}
