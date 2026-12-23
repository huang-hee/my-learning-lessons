public class Interrupted {
    public static void main(String[] args) throws InterruptedException {
        System.out.println("只是接住：" + run(false));
        System.out.println("恢复中断标记：" + run(true));
    }

    static String run(boolean restore) throws InterruptedException {
        int[] rounds = {0};
        Thread worker = new Thread(() -> {
            // region loop
            while (!Thread.currentThread().isInterrupted() && rounds[0] < 5) {
                rounds[0]++;
                try {
                    Thread.sleep(200);
                } catch (InterruptedException e) {
                    // 走到这里时，中断标记已经被清掉了
                    if (restore) Thread.currentThread().interrupt();
                }
            }
            // endregion loop
        });
        worker.start();
        // 等它进入第一次 sleep，再请它停下
        while (worker.getState() != Thread.State.TIMED_WAITING) Thread.onSpinWait();
        worker.interrupt();
        worker.join();
        return "收到停止请求后，一共跑了 " + rounds[0] + " 轮";
    }
}
