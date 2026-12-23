import java.util.concurrent.CountDownLatch;

/**
 * 同时开很多个只是等着的线程，看花多少时间、进程多占多少内存。
 * 用法：java ThreadCost.java platform 5000 或 java ThreadCost.java virtual 5000
 */
public class ThreadCost {
    public static void main(String[] args) throws Exception {
        String kind = args[0];
        int count = Integer.parseInt(args[1]);
        // region start
        Thread.Builder builder =
                kind.equals("virtual") ? Thread.ofVirtual() : Thread.ofPlatform();
        CountDownLatch started = new CountDownLatch(count);
        CountDownLatch release = new CountDownLatch(1);
        long memoryBefore = memoryKb();
        long begin = System.nanoTime();
        for (int i = 0; i < count; i++) {
            builder.start(() -> {
                started.countDown();
                waitFor(release); // 停在这里，像在等一次网络响应
            });
        }
        started.await();
        // endregion start
        long millis = (System.nanoTime() - begin) / 1_000_000;
        long kb = memoryKb() - memoryBefore;
        System.out.printf(
                "%s：%d 个线程同时等着，启动用了 %d 毫秒，进程多占 %d MB，平均每个 %.1f KB%n",
                kind, count, millis, kb / 1024, (double) kb / count);
        release.countDown();
    }

    static void waitFor(CountDownLatch latch) {
        try {
            latch.await();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /** 进程实际占用的物理内存，用 macOS、Linux 自带的 ps 查。 */
    static long memoryKb() throws Exception {
        long pid = ProcessHandle.current().pid();
        Process ps = new ProcessBuilder("ps", "-o", "rss=", "-p", "" + pid).start();
        return Long.parseLong(new String(ps.getInputStream().readAllBytes()).trim());
    }
}
