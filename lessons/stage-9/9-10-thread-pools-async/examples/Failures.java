import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 异步链里的异常：包了一层，跳过后续，直到有人接住。 */
public class Failures {
    static final ExecutorService pool = Executors.newFixedThreadPool(3);

    static String search() {
        throw new IllegalStateException("搜索服务坏了");
    }

    static String slowTool() {
        try {
            Thread.sleep(200);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        System.out.println("  另一个工具做完了");
        return "好的";
    }

    public static void main(String[] args) {
        // region join
        try {
            CompletableFuture.supplyAsync(Failures::search, pool)
                    .thenApply(text -> "这一步不会执行")
                    .join();
        } catch (CompletionException e) {
            System.out.println(e.getClass().getSimpleName() + "，原因是 " + e.getCause());
        }
        // endregion join

        // region handle
        String fallback = CompletableFuture.supplyAsync(Failures::search, pool)
                .exceptionally(error -> "降级：" + error)
                .join();
        System.out.println(fallback);
        String either = CompletableFuture.supplyAsync(Failures::search, pool)
                .handle((text, error) -> error == null ? text : "出错了")
                .join();
        System.out.println(either);
        // endregion handle

        // region all
        CompletableFuture<String> bad = CompletableFuture.supplyAsync(Failures::search, pool);
        CompletableFuture<String> good = CompletableFuture.supplyAsync(Failures::slowTool, pool);
        long begin = System.nanoTime();
        try {
            CompletableFuture.allOf(bad, good).join();
        } catch (CompletionException e) {
            long waited = (System.nanoTime() - begin) / 1_000_000;
            System.out.println("allOf 失败，等了" + (waited > 150 ? "另一个工具" : "不到另一个工具做完"));
        }
        // endregion all
        pool.shutdown();
    }
}
