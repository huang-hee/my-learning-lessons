import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;

/** 加了 volatile，计数照样丢；换成原子类不丢。 */
public class VolatileCounter {
    // region fields
    static volatile int volatileCount;
    static final AtomicInteger atomicCount = new AtomicInteger();
    // endregion fields

    public static void main(String[] args) throws InterruptedException {
        CountDownLatch start = new CountDownLatch(1);
        // region work
        Runnable work = () -> {
            try {
                start.await();
            } catch (InterruptedException e) {
                return;
            }
            for (int i = 0; i < 100_000; i++) {
                volatileCount++;
                atomicCount.incrementAndGet();
            }
        };
        // endregion work
        Thread a = new Thread(work);
        Thread b = new Thread(work);
        a.start();
        b.start();
        start.countDown();
        a.join();
        b.join();
        System.out.println("volatile：" + volatileCount);
        System.out.println("AtomicInteger：" + atomicCount.get());
    }
}
