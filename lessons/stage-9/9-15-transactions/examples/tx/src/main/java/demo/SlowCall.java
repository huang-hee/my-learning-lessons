package demo;

import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.function.Consumer;
import java.util.stream.IntStream;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/** 在事务里调用模型，和在事务外面调用，差多少。 */
public class SlowCall {
    // region service
    @Service
    static class Runs {
        private final Store store;
        private final TransactionTemplate tx;

        Runs(Store store, TransactionTemplate tx) {
            this.store = store;
            this.tx = tx;
        }

        @Transactional
        public void inside(String runId) {
            store.setStatus(runId, "running");
            callModel();
            store.setStatus(runId, "succeeded");
            store.addEvent(runId, "run.completed");
        }

        public void outside(String runId) {
            store.setStatus(runId, "running");
            callModel();
            tx.executeWithoutResult(status -> {
                store.setStatus(runId, "succeeded");
                store.addEvent(runId, "run.completed");
            });
        }
    }
    // endregion service

    /** 模型要 500 毫秒才回复。 */
    static void callModel() {
        try {
            Thread.sleep(500);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    public static void main(String[] args) {
        String[] options = {
            "--spring.datasource.hikari.maximum-pool-size=2",
            "--spring.datasource.hikari.connection-timeout=2000"
        };
        try (var app = Demo.start(options, Runs.class)) {
            Runs runs = app.getBean(Runs.class);
            System.out.println("20 个运行同时执行，连接池最多 2 个连接，借连接最多等 2 秒");
            measure("在事务里调用模型", "a", runs::inside);
            measure("在事务外调用模型", "b", runs::outside);
        }
    }

    private static void measure(String title, String prefix, Consumer<String> run) {
        long start = System.nanoTime();
        int failed = 0;
        try (var threads = Executors.newVirtualThreadPerTaskExecutor()) {
            var tasks = IntStream.range(0, 20)
                    .<Future<?>>mapToObj(i -> threads.submit(() -> run.accept(prefix + i)))
                    .toList();
            for (Future<?> task : tasks) {
                if (!Demo.attempt(task::get).equals("正常返回")) failed++;
            }
        }
        System.out.println("  " + title + "：成功 " + (20 - failed) + "，借不到连接 " + failed
                + "，用时 " + (System.nanoTime() - start) / 1_000_000 + " 毫秒");
    }
}
