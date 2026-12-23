import java.util.concurrent.CountDownLatch;

/** 两个线程各加十万次，总数对不上。 */
public class LostUpdate {
    // region counter
    static class Counter {
        int value;

        void increment() {
            value++;
        }
    }
    // endregion counter

    // region race
    /** 两个线程都等在起跑线上，一起开始。 */
    static int race() throws InterruptedException {
        Counter counter = new Counter();
        CountDownLatch start = new CountDownLatch(1);
        Runnable work = () -> {
            try {
                start.await();
            } catch (InterruptedException e) {
                return;
            }
            for (int i = 0; i < 100_000; i++) counter.increment();
        };
        Thread a = new Thread(work);
        Thread b = new Thread(work);
        a.start();
        b.start();
        start.countDown();
        a.join();
        b.join();
        return counter.value;
    }
    // endregion race

    public static void main(String[] args) throws InterruptedException {
        for (int i = 1; i <= 5; i++) System.out.println("第 " + i + " 次：应为 200000，实际 " + race());
    }
}
