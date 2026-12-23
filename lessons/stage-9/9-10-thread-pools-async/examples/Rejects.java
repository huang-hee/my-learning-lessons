import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.RejectedExecutionHandler;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** 一个线程、只能排一个的线程池，连续来四个任务，四种拒绝策略各怎么处理。 */
public class Rejects {
    // region trial
    static void trial(RejectedExecutionHandler policy) {
        System.out.println(policy.getClass().getSimpleName());
        ThreadPoolExecutor pool = new ThreadPoolExecutor(
                1, 1, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(1), policy);
        for (int i = 1; i <= 4; i++) {
            int id = i;
            try {
                pool.execute(() -> work(id));
            } catch (RejectedExecutionException e) {
                System.out.println("  任务 " + id + " 抛出 RejectedExecutionException");
            }
        }
        pool.close(); // 等已经接下的做完
    }
    // endregion trial

    static void work(int id) {
        try {
            Thread.sleep(id == 3 ? 150 : 100); // 任务 3 久一点，轮到任务 4 时队列已经空出来
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        System.out.println("  任务 " + id + " 在 " + Thread.currentThread().getName() + " 上做完");
    }

    public static void main(String[] args) {
        trial(new ThreadPoolExecutor.AbortPolicy());
        trial(new ThreadPoolExecutor.CallerRunsPolicy());
        trial(new ThreadPoolExecutor.DiscardPolicy());
        trial(new ThreadPoolExecutor.DiscardOldestPolicy());
    }
}
