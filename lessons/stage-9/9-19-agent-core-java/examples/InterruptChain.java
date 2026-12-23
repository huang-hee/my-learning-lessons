import java.util.concurrent.CountDownLatch;
import java.util.concurrent.FutureTask;

/**
 * 取消怎样从一个线程传到另一个线程：外面的线程在等里面的结果，中断外面的，里面的也要停。
 * 运行：java InterruptChain.java
 */
public class InterruptChain {

    public static void main(String[] args) throws Exception {
        System.out.println("只中断外层，没有 cancel：");
        run(false);
        System.out.println("外层在 finally 里 cancel(true)：");
        run(true);
    }

    // region 一层层传下去
    static void run(boolean cancelInner) throws Exception {
        CountDownLatch started = new CountDownLatch(1);
        FutureTask<String> request = new FutureTask<>(() -> {
            started.countDown();
            Thread.sleep(500); // 假装在读模型的流
            System.out.println("  里层：读完了，没人要的结果");
            return "回复";
        });
        Thread inner = Thread.ofVirtual().start(request);
        Thread outer = Thread.ofVirtual().start(() -> {
            try {
                request.get();
            } catch (Exception e) {
                System.out.println("  外层：" + e.getClass().getSimpleName() + "，不再等了");
            } finally {
                if (cancelInner) {
                    request.cancel(true);
                }
            }
        });
        started.await();
        outer.interrupt(); // 取消接口做的事
        outer.join();
        inner.join();
        System.out.println("  里层的线程结束，request.isCancelled() = " + request.isCancelled());
    }
    // endregion 一层层传下去
}
