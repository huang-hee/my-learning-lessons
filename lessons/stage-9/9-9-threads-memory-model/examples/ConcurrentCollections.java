import java.util.List;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;

/** 并发集合：单个方法是安全的，几个方法连起来不是。 */
public class ConcurrentCollections {
    interface Step {
        void run() throws InterruptedException;
    }

    /** 四个线程一起开始，各执行 step 五万次。 */
    static void fourThreads(Step step) throws InterruptedException {
        CountDownLatch start = new CountDownLatch(1);
        Thread[] threads = new Thread[4];
        for (int i = 0; i < threads.length; i++) {
            threads[i] = new Thread(() -> {
                try {
                    start.await();
                    for (int n = 0; n < 50_000; n++) step.run();
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            });
            threads[i].start();
        }
        start.countDown();
        for (Thread thread : threads) thread.join();
    }

    static void compound() throws InterruptedException {
        // region compound
        Map<String, Integer> calls = new ConcurrentHashMap<>();
        calls.put("get 再 put", 0);
        fourThreads(() -> calls.put("get 再 put", calls.get("get 再 put") + 1));
        fourThreads(() -> calls.merge("merge", 1, Integer::sum));
        System.out.println("应该都是 200000：" + calls);
        // endregion compound
    }

    static void copyOnWrite() {
        // region copy
        List<String> listeners = new CopyOnWriteArrayList<>(List.of("日志", "计费"));
        for (String listener : listeners) {
            if (listener.equals("日志")) listeners.add("告警");
            System.out.println("通知 " + listener);
        }
        System.out.println("遍历结束后有 " + listeners.size() + " 个");
        // endregion copy
    }

    static void queue() throws InterruptedException {
        // region queue
        BlockingQueue<String> queue = new ArrayBlockingQueue<>(2);
        Thread producer = new Thread(() -> {
            try {
                for (int i = 1; i <= 5; i++) {
                    queue.put("消息 " + i);
                    System.out.println("放进 " + i);
                }
                queue.put("结束");
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        });
        producer.start();
        Thread.sleep(200);
        System.out.println("还没人取，生产者：" + producer.getState());
        for (String item = queue.take(); !item.equals("结束"); item = queue.take()) {
            System.out.println("    取出 " + item);
            Thread.sleep(20);
        }
        // endregion queue
    }

    public static void main(String[] args) throws InterruptedException {
        compound();
        copyOnWrite();
        queue();
    }
}
