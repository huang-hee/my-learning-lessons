import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/** 任务里的异常去哪了：execute 会打印，submit 一声不吭。 */
public class Swallowed {
    static void broken() {
        throw new IllegalStateException("工具坏了");
    }

    public static void main(String[] args) throws InterruptedException {
        ExecutorService pool = Executors.newFixedThreadPool(1);

        System.out.println("① submit，不看结果");
        // region submit
        Future<?> result = pool.submit(Swallowed::broken);
        // endregion submit
        Thread.sleep(100);

        System.out.println("② 对它调用 get");
        // region get
        try {
            result.get();
        } catch (ExecutionException e) {
            System.out.println(e);
            System.out.println("真正的原因：" + e.getCause());
        }
        // endregion get

        System.out.println("③ execute");
        // region execute
        pool.execute(Swallowed::broken);
        // endregion execute
        Thread.sleep(100);
        pool.shutdown();
    }
}
