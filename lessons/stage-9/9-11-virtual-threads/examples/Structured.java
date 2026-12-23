import java.util.concurrent.StructuredTaskScope;

/** 结构化并发，JDK 21 里是预览特性：java --enable-preview --source 21 Structured.java */
public class Structured {
    public static void main(String[] args) throws Exception {
        long begin = System.nanoTime();
        // region scope
        try (var scope = new StructuredTaskScope.ShutdownOnFailure()) {
            var notes = scope.fork(() -> slow("查笔记", 3000));
            var mails = scope.fork(() -> fail("查邮件"));
            scope.join(); // 等到全部完成，或者有一个失败
            scope.throwIfFailed();
            System.out.println(notes.get() + mails.get());
        } catch (Exception e) {
            System.out.println("整组失败：" + e.getCause().getMessage());
        }
        // endregion scope
        System.out.println("用了 " + (System.nanoTime() - begin) / 1_000_000 + " 毫秒");
    }

    static String slow(String name, long millis) throws InterruptedException {
        try {
            Thread.sleep(millis);
            return name;
        } catch (InterruptedException e) {
            System.out.println(name + "被中断");
            throw e;
        }
    }

    static String fail(String name) throws InterruptedException {
        Thread.sleep(50);
        throw new IllegalStateException(name + "失败了");
    }
}
