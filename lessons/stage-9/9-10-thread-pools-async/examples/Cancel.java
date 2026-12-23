import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/** 取消到底做了什么：Future 会中断线程，CompletableFuture 不会。 */
public class Cancel {
    static void tool(String name) {
        try {
            Thread.sleep(300);
            System.out.println("  " + name + "：还是做完了");
        } catch (InterruptedException e) {
            System.out.println("  " + name + "：被中断，停下");
        }
    }

    public static void main(String[] args) throws InterruptedException {
        try (ExecutorService pool = Executors.newFixedThreadPool(3)) {
            // region future
            Future<?> interrupted = pool.submit(() -> tool("cancel(true)"));
            Future<?> left = pool.submit(() -> tool("cancel(false)"));
            Thread.sleep(50);
            interrupted.cancel(true);
            left.cancel(false);
            System.out.println("Future 都显示已取消：" + interrupted.isCancelled() + " " + left.isCancelled());
            // endregion future

            // region completable
            CompletableFuture<Void> promise =
                    CompletableFuture.runAsync(() -> tool("CompletableFuture"), pool);
            Thread.sleep(50);
            promise.cancel(true);
            try {
                promise.join();
            } catch (CancellationException e) {
                System.out.println("等它的人立刻拿到 CancellationException");
            }
            // endregion completable
        }
    }
}
