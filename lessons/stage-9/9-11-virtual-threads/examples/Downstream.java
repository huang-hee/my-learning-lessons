import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicInteger;

/** 下游最多同时处理 10 个，超过就拒绝。一千个虚拟线程去调它，限流前后各跑一次。 */
public class Downstream {
    static final int CAPACITY = 10;

    public static void main(String[] args) throws Exception {
        run("不限流：  ", new Semaphore(Integer.MAX_VALUE));
        run("限 10 个：", new Semaphore(CAPACITY));
    }

    static void run(String label, Semaphore permits) throws Exception {
        AtomicInteger inFlight = new AtomicInteger();
        List<Future<Boolean>> results = new ArrayList<>();
        long begin = System.nanoTime();
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            for (int i = 0; i < 1000; i++) {
                // region limited
                results.add(executor.submit(() -> {
                    permits.acquire(); // 没有名额就停在这里，停着不占载体线程
                    try {
                        return callDownstream(inFlight);
                    } finally {
                        permits.release();
                    }
                }));
                // endregion limited
            }
        }
        int ok = 0;
        for (Future<Boolean> result : results) if (result.get()) ok++;
        System.out.println(label + "成功 " + ok + " 个，被下游拒绝 " + (1000 - ok) + " 个，用了 "
                + (System.nanoTime() - begin) / 1_000_000 + " 毫秒");
    }

    /** 假的下游：每个请求处理 10 毫秒，同时超过 10 个就拒绝。 */
    static boolean callDownstream(AtomicInteger inFlight) throws InterruptedException {
        try {
            if (inFlight.incrementAndGet() > CAPACITY) return false;
            Thread.sleep(10);
            return true;
        } finally {
            inFlight.decrementAndGet();
        }
    }
}
