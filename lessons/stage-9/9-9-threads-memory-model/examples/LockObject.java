import java.util.concurrent.CountDownLatch;

/** synchronized 锁的是一个对象：几个线程用的不是同一个，就等于没锁。 */
public class LockObject {
    static int total;

    // region each-own
    /** 每个实例锁自己，改的却是同一个 static 变量。 */
    static class EachOwnLock {
        synchronized void add() {
            total++;
        }
    }
    // endregion each-own

    // region shared
    /** 用同一个对象当锁。 */
    static class SharedLock {
        private static final Object lock = new Object();

        void add() {
            synchronized (lock) {
                total++;
            }
        }
    }
    // endregion shared

    // region reentrant
    static class Meter {
        private int calls;
        private int tokens;

        synchronized void addCall(int count) {
            calls++;
            addTokens(count);
        }

        synchronized void addTokens(int count) {
            tokens += count;
        }

        synchronized String show() {
            return calls + " 次，" + tokens + " token";
        }
    }
    // endregion reentrant

    // region half
    static class HalfLocked {
        private int value;

        synchronized void increment() {
            value++;
        }

        /** 忘了加锁：可能读到旧值。 */
        int get() {
            return value;
        }
    }
    // endregion half

    static int run(Runnable a, Runnable b) throws InterruptedException {
        total = 0;
        CountDownLatch start = new CountDownLatch(1);
        Thread first = new Thread(() -> repeat(start, a));
        Thread second = new Thread(() -> repeat(start, b));
        first.start();
        second.start();
        start.countDown();
        first.join();
        second.join();
        return total;
    }

    static void repeat(CountDownLatch start, Runnable work) {
        try {
            start.await();
        } catch (InterruptedException e) {
            return;
        }
        for (int i = 0; i < 100_000; i++) work.run();
    }

    public static void main(String[] args) throws InterruptedException {
        System.out.println("两个实例各锁各的：" + run(new EachOwnLock()::add, new EachOwnLock()::add));
        System.out.println("共用一把锁：" + run(new SharedLock()::add, new SharedLock()::add));
        Meter meter = new Meter();
        meter.addCall(300);
        System.out.println("拿着锁再进同一把锁：" + meter.show());
    }
}
