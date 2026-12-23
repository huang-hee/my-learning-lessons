import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.locks.ReentrantLock;

/**
 * 令牌过期，一个平台线程拿着锁去刷新，几个虚拟线程排队等这把锁，另一个虚拟线程的工作和锁无关。
 * 用法：java -Djdk.virtualThreadScheduler.parallelism=2 MonitorQueue.java synchronized 或 lock
 */
public class MonitorQueue {
    static final Object monitor = new Object();
    static final ReentrantLock lock = new ReentrantLock();

    public static void main(String[] args) throws Exception {
        boolean useMonitor = args[0].equals("synchronized");
        Runnable waiter = useMonitor ? () -> withMonitor(0) : () -> withLock(0);
        Thread.ofPlatform().start(() -> {
            if (useMonitor) withMonitor(1000);
            else withLock(1000);
        });
        pause(50);

        // region probe
        List<Thread> waiting = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            waiting.add(Thread.startVirtualThread(waiter));
        }
        long begin = System.nanoTime();
        Thread other = Thread.startVirtualThread(() -> report(args[0], begin));
        // endregion probe
        other.join();
        for (Thread thread : waiting) thread.join();
    }

    static void withMonitor(long millis) {
        synchronized (monitor) {
            if (millis > 0) pause(millis);
        }
    }

    static void withLock(long millis) {
        lock.lock();
        try {
            if (millis > 0) pause(millis);
        } finally {
            lock.unlock();
        }
    }

    static void report(String kind, long begin) {
        System.out.println(
                kind + "：和锁无关的任务等了 " + (System.nanoTime() - begin) / 1_000_000 + " 毫秒才开始");
    }

    static void pause(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
