import java.util.concurrent.CountDownLatch;

/** 一直开平台线程，直到操作系统不给，或者开满两万个；再开一百万个虚拟线程。 */
public class HowMany {
    public static void main(String[] args) throws Exception {
        CountDownLatch release = new CountDownLatch(1);
        // region platform
        int count = 0;
        try {
            while (count < 20_000) {
                Thread.ofPlatform().start(() -> waitFor(release));
                count++;
            }
            System.out.println("平台线程开了 " + count + " 个，没到上限");
        } catch (OutOfMemoryError e) {
            System.out.println(
                    "平台线程开到第 " + count + " 个：" + e.getMessage());
        }
        // endregion platform
        release.countDown();

        CountDownLatch started = new CountDownLatch(1_000_000);
        CountDownLatch go = new CountDownLatch(1);
        for (int i = 0; i < 1_000_000; i++) {
            Thread.startVirtualThread(() -> {
                started.countDown();
                waitFor(go);
            });
        }
        started.await();
        Runtime runtime = Runtime.getRuntime();
        System.out.println(
                "虚拟线程开了 1000000 个，都在等，堆用了 "
                        + (runtime.totalMemory() - runtime.freeMemory()) / 1024 / 1024 + " MB");
        go.countDown();
    }

    static void waitFor(CountDownLatch latch) {
        try {
            latch.await();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
