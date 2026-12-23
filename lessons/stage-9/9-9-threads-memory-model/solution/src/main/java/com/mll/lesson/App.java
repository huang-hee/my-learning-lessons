package com.mll.lesson;

import java.time.Duration;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;

/** 示例程序：八个线程同时用这四个类，看结果对不对。 */
public class App {
    private static final int THREADS = 8;

    private interface Step {
        void run(int index) throws InterruptedException;
    }

    /** 八个线程等在起跑线上，一起执行 step，全部结束才返回。 */
    private static void together(Step step) throws InterruptedException {
        CountDownLatch start = new CountDownLatch(1);
        Thread[] threads = new Thread[THREADS];
        for (int i = 0; i < THREADS; i++) {
            int index = i;
            threads[i] = new Thread(() -> {
                try {
                    start.await();
                    step.run(index);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }, "request-" + i);
            threads[i].start();
        }
        start.countDown();
        for (Thread thread : threads) thread.join();
    }

    public static void main(String[] args) throws InterruptedException {
        UsageMeter meter = new UsageMeter();
        together(index -> {
            for (int i = 0; i < 10_000; i++) meter.add("s1", 10, 3);
        });
        System.out.println("① 8 个线程各记 10000 次用量，应为 80000 次、800000、240000");
        System.out.println("   实际 " + meter.snapshot().get("s1"));

        RunRegistry registry = new RunRegistry();
        AtomicInteger launched = new AtomicInteger();
        Set<Run> seen = ConcurrentHashMap.newKeySet();
        together(index -> seen.add(registry.startOrJoin("s1", () -> {
            pause(20); // 启动一次运行要花点时间
            return new Run("run-" + launched.incrementAndGet());
        })));
        System.out.println("② 同一个会话 8 个请求同时来，启动了 " + launched + " 次运行，拿到的：" + seen.size() + " 种");

        QuotaBook book = new QuotaBook(Map.of("s1", 1000L, "s2", 1000L));
        together(index -> {
            for (int i = 0; i < 10_000; i++) {
                if (index % 2 == 0) book.transfer("s1", "s2", 1);
                else book.transfer("s2", "s1", 1);
            }
        });
        long left = book.balance("s1");
        long right = book.balance("s2");
        System.out.println("③ 两边互转 80000 次，总额应为 2000，实际 " + (left + right));

        ApprovalGate gate = new ApprovalGate();
        Thread user = new Thread(() -> {
            pause(200);
            gate.decide(Decision.APPROVED);
        });
        long begin = System.nanoTime();
        user.start();
        Decision decision = gate.awaitDecision(Duration.ofSeconds(3));
        long waited = (System.nanoTime() - begin) / 1_000_000;
        System.out.println("④ 用户 200 毫秒后点了批准，工具等到的是 " + decision + "，等了约 " + waited / 100 * 100 + " 毫秒");
        user.join();
    }

    private static void pause(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
