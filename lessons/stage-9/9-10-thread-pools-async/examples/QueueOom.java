import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 任务来得比做得快，无界队列一直涨。只在堆很小时才会真的执行，用 java -Xmx32m 运行。 */
public class QueueOom {
    public static void main(String[] args) {
        long heapMb = Runtime.getRuntime().maxMemory() / 1024 / 1024;
        if (heapMb > 64) {
            System.out.println("现在堆的上限是 " + heapMb + " MB，这个示例会把它占满，没有执行。换成：");
            System.out.println("java -Xmx32m examples/QueueOom.java");
            return;
        }

        // region pile
        ExecutorService pool = Executors.newFixedThreadPool(2);
        int submitted = 0;
        byte[] reserve = new byte[1_000_000]; // 留一点，内存满了还能打印
        try {
            while (true) {
                byte[] body = new byte[10_000]; // 每个任务带着 10 KB 的请求体
                pool.execute(() -> handle(body));
                submitted++;
            }
        } catch (OutOfMemoryError e) {
            reserve = null;
            System.out.println("提交到第 " + submitted + " 个时：" + e.getMessage());
            System.exit(1);
        }
        // endregion pile
    }

    static void handle(byte[] body) {
        try {
            Thread.sleep(1000);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
