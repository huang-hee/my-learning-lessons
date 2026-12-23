/** 给一条线程要一个大得离谱的栈，操作系统拒绝，不用真的开出几千条线程。 */
public class ThreadOom {
    public static void main(String[] args) {
        // region start
        long stackSize = 1L << 50;
        Thread worker = new Thread(null, () -> System.out.println("开始工作"), "worker", stackSize);
        try {
            worker.start();
        } catch (OutOfMemoryError error) {
            System.out.println(error);
        }
        // endregion start
    }
}
