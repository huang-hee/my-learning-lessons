import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.LongAdder;
import java.util.concurrent.locks.ReentrantLock;

/** 几种正确的计数办法，没人抢和八个线程抢时各要多久。 */
public class CounterCost {
    static final int TOTAL = 8_000_000;

    static long guarded;
    static final Object monitor = new Object();
    static final ReentrantLock lock = new ReentrantLock();
    static final AtomicLong atomic = new AtomicLong();
    static final LongAdder adder = new LongAdder();

    // region ways
    static void withMonitor() {
        synchronized (monitor) {
            guarded++;
        }
    }

    static void withLock() {
        lock.lock();
        try {
            guarded++;
        } finally {
            lock.unlock();
        }
    }

    static void withAtomic() {
        atomic.incrementAndGet();
    }

    static void withAdder() {
        adder.increment();
    }
    // endregion ways

    /** 总次数固定，平均分给几个线程，返回每次加一平均用多少纳秒。 */
    static double measure(int threads, Runnable once) throws InterruptedException {
        CountDownLatch start = new CountDownLatch(1);
        Thread[] workers = new Thread[threads];
        for (int i = 0; i < threads; i++) {
            workers[i] = new Thread(() -> {
                try {
                    start.await();
                } catch (InterruptedException e) {
                    return;
                }
                for (int n = 0; n < TOTAL / threads; n++) once.run();
            });
            workers[i].start();
        }
        long begin = System.nanoTime();
        start.countDown();
        for (Thread worker : workers) worker.join();
        return (System.nanoTime() - begin) / (double) TOTAL;
    }

    static void row(String name, Runnable once) throws InterruptedException {
        measure(1, once); // 先跑一遍，让 JIT 编译好
        System.out.printf("%8.1f %10.1f   %s%n", measure(1, once), measure(8, once), name);
    }

    public static void main(String[] args) throws InterruptedException {
        System.out.println("  1 个线程   8 个线程   平均每次加一的纳秒数");
        row("synchronized", CounterCost::withMonitor);
        row("ReentrantLock", CounterCost::withLock);
        row("AtomicLong", CounterCost::withAtomic);
        row("LongAdder", CounterCost::withAdder);
    }
}
