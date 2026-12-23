import java.util.concurrent.Executors;

/** 三个虚拟线程停在同一个工具里 60 秒，用来试线程转储。看完按 Ctrl+C 结束。 */
public class StuckTools {
    public static void main(String[] args) {
        System.out.println("进程号 " + ProcessHandle.current().pid());
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            for (int i = 0; i < 3; i++) executor.submit(StuckTools::callCrm);
        }
    }

    static String callCrm() throws InterruptedException {
        Thread.sleep(60_000);
        return "ok";
    }
}
