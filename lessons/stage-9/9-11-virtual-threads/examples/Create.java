import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadFactory;

/** 四种创建虚拟线程的写法。 */
public class Create {
    public static void main(String[] args) throws Exception {
        // region direct
        Thread first = Thread.startVirtualThread(() -> say("startVirtualThread"));
        first.join();

        Thread named = Thread.ofVirtual()
                .name("search-notes")
                .start(() -> say("ofVirtual"));
        named.join();
        // endregion direct

        // region facts
        System.out.println("isVirtual=" + named.isVirtual());
        System.out.println("isDaemon=" + named.isDaemon());
        // endregion facts

        // region executor
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            Future<Integer> notes = executor.submit(() -> 3);
            Future<Integer> mails = executor.submit(() -> 5);
            System.out.println("合计 " + (notes.get() + mails.get()));
        } // close() 会等两个任务都结束
        // endregion executor

        // region factory
        ThreadFactory factory = Thread.ofVirtual().name("tool-", 1).factory();
        try (var executor = Executors.newThreadPerTaskExecutor(factory)) {
            for (String tool : List.of("search", "read", "write")) {
                executor.execute(() -> say(tool));
            }
        }
        // endregion factory
    }

    static void say(String text) {
        System.out.println(text + " 运行在 " + Thread.currentThread());
    }
}
