import java.util.concurrent.locks.LockSupport;

/** 把六种线程状态逐个造出来，用 getState 看。 */
public class States {
    static final Object lock = new Object();

    static void show(String when, Thread thread) {
        System.out.printf("%-14s %s%n", thread.getState(), when);
    }

    /** 等到线程真的停下来再看它的状态。 */
    static void settle() throws InterruptedException {
        Thread.sleep(100);
    }

    static void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    public static void main(String[] args) throws InterruptedException {
        // region simple
        Thread spin = new Thread(() -> {
            while (!Thread.currentThread().isInterrupted()) Thread.onSpinWait();
        });
        show("new 出来，还没 start", spin);
        spin.start();
        settle();
        show("正在执行代码", spin);
        spin.interrupt();
        spin.join();
        show("run 返回了", spin);
        // endregion simple

        // region waiting
        Thread sleeper = new Thread(() -> sleep(300));
        sleeper.start();
        settle();
        show("在 Thread.sleep(300) 里", sleeper);

        Thread parked = new Thread(LockSupport::park);
        parked.setDaemon(true);
        parked.start();
        settle();
        show("在 park 里等别人叫醒", parked);

        Thread blocked = new Thread(() -> {
            synchronized (lock) {
                System.out.println("               拿到锁了");
            }
        });
        synchronized (lock) {
            blocked.start();
            settle();
            show("想进 synchronized，锁在 main 手里", blocked);
        }
        blocked.join();
        // endregion waiting

        // region io
        Thread reading = new Thread(() -> {
            try (var server = new java.net.ServerSocket(0)) {
                server.accept();
            } catch (java.io.IOException e) {
                throw new java.io.UncheckedIOException(e);
            }
        });
        reading.setDaemon(true);
        reading.start();
        settle();
        show("在 accept 里等网络连接", reading);
        // endregion io
    }
}
