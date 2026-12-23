import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;

/** 第一次用到时才创建，而且只创建一个。 */
public class LazyInit {
    static class ModelClient {
        static final AtomicInteger created = new AtomicInteger();
        final String baseUrl;

        ModelClient() {
            created.incrementAndGet();
            baseUrl = "http://127.0.0.1:4100";
        }
    }

    // region naive
    static ModelClient naive;

    /** 错误写法：几个线程可能同时看到 null，各建一个。 */
    static ModelClient naive() {
        if (naive == null) naive = new ModelClient();
        return naive;
    }
    // endregion naive

    // region double-checked
    private static volatile ModelClient client;

    static ModelClient doubleChecked() {
        ModelClient found = client;
        if (found != null) return found; // 建好以后都走这里，不用拿锁
        synchronized (LazyInit.class) {
            if (client == null) client = new ModelClient();
            return client;
        }
    }
    // endregion double-checked

    // region holder
    private static class Holder {
        static final ModelClient CLIENT = new ModelClient();
    }

    static ModelClient holder() {
        return Holder.CLIENT;
    }
    // endregion holder

    static void eightThreads(String name, Runnable get) throws InterruptedException {
        int before = ModelClient.created.get();
        CountDownLatch start = new CountDownLatch(1);
        Thread[] threads = new Thread[8];
        for (int i = 0; i < threads.length; i++) {
            threads[i] = new Thread(() -> {
                while (start.getCount() > 0) Thread.onSpinWait();
                get.run();
            });
            threads[i].start();
        }
        Thread.sleep(50);
        start.countDown();
        for (Thread thread : threads) thread.join();
        System.out.println(name + "：建了 " + (ModelClient.created.get() - before) + " 个");
    }

    public static void main(String[] args) throws InterruptedException {
        eightThreads("不加锁", LazyInit::naive);
        eightThreads("双重检查", LazyInit::doubleChecked);
        eightThreads("静态内部类", LazyInit::holder);
    }
}
