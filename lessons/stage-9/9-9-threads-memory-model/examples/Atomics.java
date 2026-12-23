import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.atomic.AtomicStampedReference;

/** 原子类靠比较并交换（CAS）工作：值没变才写，变了就重来。 */
public class Atomics {
    static final AtomicInteger retries = new AtomicInteger();

    // region cas
    /** 不超过上限才加一，手写 CAS 循环。 */
    static boolean tryAcquire(AtomicInteger used, int limit) {
        while (true) {
            int now = used.get();
            if (now >= limit) return false;
            if (used.compareAndSet(now, now + 1)) return true;
            retries.incrementAndGet();
        }
    }
    // endregion cas

    // region state
    record State(String status, int version) {}

    static final AtomicReference<State> state = new AtomicReference<>(new State("running", 1));

    static void finish(String status) {
        state.updateAndGet(old -> new State(status, old.version() + 1));
    }
    // endregion state

    public static void main(String[] args) throws InterruptedException {
        // region single
        AtomicInteger count = new AtomicInteger(5);
        System.out.println("期望 5，换成 6：" + count.compareAndSet(5, 6));
        System.out.println("期望 5，换成 7：" + count.compareAndSet(5, 7) + "，现在是 " + count.get());
        // endregion single

        AtomicInteger used = new AtomicInteger();
        AtomicInteger granted = new AtomicInteger();
        CountDownLatch start = new CountDownLatch(1);
        Thread[] threads = new Thread[8];
        for (int i = 0; i < threads.length; i++) {
            threads[i] = new Thread(() -> {
                try {
                    start.await();
                } catch (InterruptedException e) {
                    return;
                }
                for (int n = 0; n < 50_000; n++) if (tryAcquire(used, 100_000)) granted.incrementAndGet();
            });
            threads[i].start();
        }
        start.countDown();
        for (Thread thread : threads) thread.join();
        System.out.println("上限 100000，发出去 " + granted + " 个，重试了 " + retries + " 次");

        finish("done");
        System.out.println(state.get());

        // region aba
        AtomicReference<String> top = new AtomicReference<>("A");
        String seen = top.get();
        top.set("B"); // 这两行假装是别的线程做的
        top.set("A");
        System.out.println("只比较值：" + top.compareAndSet(seen, "C"));

        AtomicStampedReference<String> stamped = new AtomicStampedReference<>("A", 0);
        int stamp = stamped.getStamp();
        stamped.set("B", 1);
        stamped.set("A", 2);
        System.out.println("同时比较版本号：" + stamped.compareAndSet("A", "C", stamp, stamp + 1));
        // endregion aba
    }
}
