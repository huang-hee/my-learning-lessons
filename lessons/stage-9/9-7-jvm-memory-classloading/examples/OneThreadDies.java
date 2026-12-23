/** 一条线程内存溢出了，别的线程还在运行。用 -Xmx32m 运行。 */
public class OneThreadDies {
    public static void main(String[] args) throws InterruptedException {
        // region threads
        Thread export = new Thread(() -> System.out.println(new byte[100_000_000].length), "导出");
        export.start();
        export.join();
        System.out.println("main 还在运行，导出线程活着：" + export.isAlive());
        // endregion threads
    }
}
