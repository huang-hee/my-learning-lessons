import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.atomic.AtomicInteger;

/** 线程工厂：给线程起名字，顺便接住没人管的异常。 */
public class Named {
    // region factory
    static ThreadFactory named(String prefix) {
        AtomicInteger next = new AtomicInteger(1);
        return task -> {
            Thread thread = new Thread(task, prefix + next.getAndIncrement());
            thread.setUncaughtExceptionHandler((t, e) ->
                    System.out.println("[" + t.getName() + "] 没有接住的异常：" + e.getMessage()));
            return thread;
        };
    }
    // endregion factory

    static void hello() {
        System.out.println("[" + Thread.currentThread().getName() + "] 干活");
    }

    public static void main(String[] args) {
        try (ExecutorService plain = Executors.newFixedThreadPool(1);
                ExecutorService tools = Executors.newFixedThreadPool(1, named("tool-"))) {
            plain.execute(Named::hello);
            tools.execute(Named::hello);
            tools.execute(() -> {
                throw new IllegalStateException("工具坏了");
            });
        }
    }
}
