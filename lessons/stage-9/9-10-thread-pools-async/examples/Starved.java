import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/** 任务在线程池里等同一个线程池里的另一个任务：线程都在等，没人干活。 */
public class Starved {
    public static void main(String[] args) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(2);
        // region nested
        Runnable run = () -> {
            Future<String> tool = pool.submit(() -> "工具的结果");
            try {
                System.out.println("拿到" + tool.get());
            } catch (Exception e) {
                System.out.println("等工具的时候被中断");
            }
        };
        Future<?> first = pool.submit(run);
        Future<?> second = pool.submit(run);
        // endregion nested
        try {
            first.get(1, TimeUnit.SECONDS);
            second.get(1, TimeUnit.SECONDS);
        } catch (TimeoutException e) {
            System.out.println("一秒了还没有结果：" + pool);
        }
        pool.shutdownNow();
    }
}
