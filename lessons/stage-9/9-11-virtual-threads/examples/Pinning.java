import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.locks.ReentrantLock;

/** 八个任务各有一把自己的锁，拿着锁等 200 毫秒。用法：java Pinning.java synchronized 或 java Pinning.java lock */
public class Pinning {
    public static void main(String[] args) throws Exception {
        boolean monitor = args[0].equals("synchronized");
        long begin = System.nanoTime();
        List<Thread> threads = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            threads.add(Thread.startVirtualThread(monitor ? Pinning::withMonitor : Pinning::withLock));
        }
        for (Thread thread : threads) thread.join();
        System.out.println(args[0] + "：8 个任务用了 " + (System.nanoTime() - begin) / 1_000_000 + " 毫秒");
    }

    // region monitor
    static void withMonitor() {
        Object own = new Object(); // 每个任务一把，谁也不用等谁
        synchronized (own) {
            callUpstream();
        }
    }
    // endregion monitor

    // region lock
    static void withLock() {
        ReentrantLock own = new ReentrantLock();
        own.lock();
        try {
            callUpstream();
        } finally {
            own.unlock();
        }
    }
    // endregion lock

    static void callUpstream() {
        try {
            Thread.sleep(200);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
