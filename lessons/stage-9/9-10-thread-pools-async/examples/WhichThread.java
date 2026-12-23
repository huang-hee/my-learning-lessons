import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/** 链上的每一步在哪个线程上执行。 */
public class WhichThread {
    static ExecutorService named(String prefix, int size) {
        AtomicInteger next = new AtomicInteger(1);
        return Executors.newFixedThreadPool(size, task -> new Thread(task, prefix + next.getAndIncrement()));
    }

    static <T> T log(String step, T value) {
        System.out.printf("  %-27s %s%n", step, Thread.currentThread().getName());
        return value;
    }

    static void await(CountDownLatch latch) {
        try {
            latch.await();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    public static void main(String[] args) {
        try (ExecutorService tools = named("tool-", 1);
                ExecutorService render = named("render-", 1)) {
            System.out.println("① 挂后续时，前一步还没完成");
            // region pending
            CountDownLatch attached = new CountDownLatch(1);
            CompletableFuture<String> chain = CompletableFuture
                    .supplyAsync(() -> {
                        await(attached); // 等后面几步都挂好了再结束
                        return log("supplyAsync(…, tools)", "三条笔记");
                    }, tools)
                    .thenApply(text -> log("thenApply", text))
                    .thenApplyAsync(text -> log("thenApplyAsync", text))
                    .thenApplyAsync(text -> log("thenApplyAsync(…, render)", text), render)
                    .thenApply(text -> log("thenApply", text));
            attached.countDown();
            chain.join();
            // endregion pending

            System.out.println("② 挂后续时，前一步早就完成了");
            // region done
            CompletableFuture<String> done = CompletableFuture.completedFuture("现成的");
            done.thenApply(text -> log("thenApply", text));
            // endregion done
        }
    }
}
