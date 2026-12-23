package com.mll.lesson;

import java.util.concurrent.CountDownLatch;

/** 测试用：让几个线程等在起跑线上，同时开始执行同一段代码。 */
final class Together {
    private Together() {}

    interface Step {
        void run(int index) throws Exception;
    }

    static void run(int threads, Step step) throws Exception {
        CountDownLatch start = new CountDownLatch(1);
        Thread[] workers = new Thread[threads];
        Exception[] failures = new Exception[threads];
        for (int i = 0; i < threads; i++) {
            int index = i;
            workers[i] = new Thread(() -> {
                try {
                    start.await();
                    step.run(index);
                } catch (Exception e) {
                    failures[index] = e;
                }
            });
            workers[i].setDaemon(true);
            workers[i].start();
        }
        start.countDown();
        for (Thread worker : workers) worker.join();
        // 别的线程里抛出的异常不会自己传过来，要带回来再抛
        for (Exception failure : failures) if (failure != null) throw failure;
    }
}
