import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * 很多虚拟线程一起占着载体线程等的时候，新的虚拟线程还能不能执行。
 * 运行：java PinnedThreads.java
 *      java "-Djdk.virtualThreadScheduler.maxPoolSize=1200" PinnedThreads.java
 */
public class PinnedThreads {

    // region 还能不能执行新任务
    interface Wait {
        void on(Object lock) throws InterruptedException;
    }

    /** count 个虚拟线程各自拿着一把锁等，半秒后再开一个，看它多久才执行。 */
    static String tryOneMore(int count, Wait wait) throws Exception {
        List<Thread> threads = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            Object lock = new Object();
            threads.add(Thread.ofVirtual().start(() -> {
                synchronized (lock) {
                    try {
                        wait.on(lock);
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                    }
                }
            }));
        }
        Thread.sleep(Duration.ofMillis(500));
        CountDownLatch done = new CountDownLatch(1);
        Thread.ofVirtual().start(done::countDown);
        boolean started = done.await(200, TimeUnit.MILLISECONDS);
        for (Thread thread : threads) {
            thread.join(); // 都结束了再试下一种，互不影响
        }
        return started ? "马上执行" : "没有载体线程可用，要等别人醒来";
    }

    public static void main(String[] args) throws Exception {
        Wait objectWait = lock -> lock.wait(1500); // Tomcat 等客户端读数据时就是这样等的
        Wait sleep = lock -> Thread.sleep(1500); // 拿着锁做别的等待

        System.out.println("100 个在 Object.wait：新任务" + tryOneMore(100, objectWait));
        System.out.println("300 个在 Object.wait：新任务" + tryOneMore(300, objectWait));
        int cores = Runtime.getRuntime().availableProcessors();
        System.out.println((cores + 2) + " 个在 synchronized 里 sleep（" + cores + " 核）：新任务"
                + tryOneMore(cores + 2, sleep));
    }
    // endregion 还能不能执行新任务
}
