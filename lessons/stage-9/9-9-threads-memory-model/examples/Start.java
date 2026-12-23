/** 启动一个线程、等它结束，以及 start 和 run 的区别。 */
public class Start {
    static void say(String text) {
        System.out.println("[" + Thread.currentThread().getName() + "] " + text);
    }

    public static void main(String[] args) throws InterruptedException {
        // region start
        Thread worker = new Thread(() -> say("调用工具"), "tool-1");
        worker.start();
        worker.join();
        say("工具做完了");
        // endregion start

        // region run
        Thread mistake = new Thread(() -> say("调用工具"), "tool-2");
        mistake.run();
        // endregion run

        // region uncaught
        Thread broken = new Thread(() -> {
            throw new IllegalStateException("工具坏了");
        }, "tool-3");
        broken.start();
        broken.join();
        say("main 没有收到异常，继续往下走");
        // endregion uncaught

        // region daemon
        Thread heartbeat = new Thread(() -> {
            while (true) Thread.onSpinWait();
        }, "heartbeat");
        heartbeat.setDaemon(true);
        heartbeat.start();
        say("main 结束");
        // endregion daemon
    }
}
