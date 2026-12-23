import java.util.concurrent.TimeUnit;

/** 中断只是打个招呼：听不听、怎么停，由被中断的线程自己决定。 */
public class Interrupting {
    static void log(String text) {
        System.out.println("[" + Thread.currentThread().getName() + "] " + text);
    }

    // region deaf
    /** 从不看中断标志，叫不停。 */
    static void deaf() {
        long until = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(300);
        while (System.nanoTime() < until) Thread.onSpinWait();
        log("做完了，中断标志是 " + Thread.currentThread().isInterrupted());
    }
    // endregion deaf

    // region polite
    /** 计算中隔一段看一眼标志。 */
    static void polite() {
        while (!Thread.currentThread().isInterrupted()) Thread.onSpinWait();
        log("看到标志，停下来了");
    }
    // endregion polite

    // region sleeping
    /** 停在会响应中断的方法里：立刻抛出异常，标志同时被清掉。 */
    static void sleeping() {
        try {
            Thread.sleep(10_000);
        } catch (InterruptedException e) {
            log("sleep 被打断，标志是 " + Thread.currentThread().isInterrupted());
        }
    }
    // endregion sleeping

    // region swallowed
    /** 错误写法：吞掉异常，循环不知道有人叫它停。 */
    static void swallowed() {
        for (int i = 1; i <= 3; i++) {
            try {
                Thread.sleep(100);
            } catch (InterruptedException ignored) {
                // 什么都不做
            }
            log("第 " + i + " 轮照常执行");
        }
    }
    // endregion swallowed

    // region rethrow
    /** 办法一：自己不处理，声明 throws，交给调用方。 */
    static String fetch() throws InterruptedException {
        Thread.sleep(100);
        return "结果";
    }
    // endregion rethrow

    // region restore
    /** 办法二：签名里不能抛（比如 Runnable），把标志补回去，再结束。 */
    static void restored() {
        for (int i = 1; i <= 3; i++) {
            try {
                log("第 " + i + " 轮拿到 " + fetch());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                log("不再做剩下的，标志是 " + Thread.currentThread().isInterrupted());
                return;
            }
        }
    }
    // endregion restore

    // region interrupt
    static void interruptAfter50ms(String name, Runnable work) throws InterruptedException {
        Thread thread = new Thread(work, name);
        thread.start();
        Thread.sleep(50);
        thread.interrupt();
        thread.join();
    }
    // endregion interrupt

    public static void main(String[] args) throws InterruptedException {
        interruptAfter50ms("deaf", Interrupting::deaf);
        interruptAfter50ms("polite", Interrupting::polite);
        interruptAfter50ms("sleeping", Interrupting::sleeping);
        interruptAfter50ms("swallowed", Interrupting::swallowed);
        interruptAfter50ms("restored", Interrupting::restored);
    }
}
