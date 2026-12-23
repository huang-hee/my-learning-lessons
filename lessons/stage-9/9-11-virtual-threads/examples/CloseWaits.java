import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/** get 设了 100 毫秒的限时，为什么还是等了 2 秒。 */
public class CloseWaits {
    public static void main(String[] args) throws Exception {
        for (boolean cancel : new boolean[] {false, true}) {
            long begin = System.nanoTime();
            // region wait
            try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
                Future<String> search = executor.submit(() -> {
                    Thread.sleep(2000);
                    return "结果";
                });
                try {
                    search.get(100, TimeUnit.MILLISECONDS);
                } catch (TimeoutException e) {
                    if (cancel) search.cancel(true); // 中断执行它的虚拟线程
                }
            }
            // endregion wait
            System.out.println(
                    (cancel ? "超时后取消" : "超时后不管") + "：用了 " + (System.nanoTime() - begin) / 1_000_000 + " 毫秒");
        }
    }
}
