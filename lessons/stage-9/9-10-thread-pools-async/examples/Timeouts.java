import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/** orTimeout 只是不再等了，工具还在继续做。 */
public class Timeouts {
    static final long begin = System.nanoTime();

    static void log(String text) {
        System.out.printf("%4d 毫秒  %s%n", (System.nanoTime() - begin) / 100_000_000 * 100, text);
    }

    static String slowTool() {
        try {
            Thread.sleep(1000);
        } catch (InterruptedException e) {
            log("工具被中断");
            return "";
        }
        log("工具做完了，占用线程一秒");
        return "结果";
    }

    public static void main(String[] args) {
        try (ExecutorService pool = Executors.newFixedThreadPool(1)) {
            // region or-timeout
            try {
                CompletableFuture.supplyAsync(Timeouts::slowTool, pool)
                        .orTimeout(200, TimeUnit.MILLISECONDS)
                        .join();
            } catch (CompletionException e) {
                log("不等了：" + e.getCause().getClass().getSimpleName());
            }
            pool.execute(() -> log("下一个任务才开始"));
            // endregion or-timeout

            // region default
            String value = new CompletableFuture<String>()
                    .completeOnTimeout("默认值", 100, TimeUnit.MILLISECONDS)
                    .join();
            log("completeOnTimeout：" + value);
            // endregion default
        }
    }
}
