import java.util.HashMap;
import java.util.Map;

/** 每处理一次运行就忘删一条记录。用 -Xmx64m 运行，大约 30 秒后内存用完。 */
public class Leak {
    // region leak
    static final class RunState {
        final byte[] transcript = new byte[20_000];
    }

    static final Map<String, RunState> ACTIVE = new HashMap<>();

    static void handle(String runId) {
        ACTIVE.put(runId, new RunState());
        // 运行结束后应当 ACTIVE.remove(runId)，这里漏了
    }
    // endregion leak

    public static void main(String[] args) throws InterruptedException {
        System.out.println("进程号 " + ProcessHandle.current().pid());
        for (int i = 0; ; i++) {
            handle("run-" + i);
            if (i % 500 == 0) System.out.println("处理了 " + i + " 次");
            Thread.sleep(10);
        }
    }
}
