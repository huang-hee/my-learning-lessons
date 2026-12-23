import java.util.ArrayDeque;
import java.util.Deque;

/** 醒来以后不再检查条件：两个线程等一条消息，醒来的第二个扑空。 */
public class WakeUp {
    static final Deque<String> items = new ArrayDeque<>();

    // region if
    static synchronized String takeWithIf() throws InterruptedException {
        if (items.isEmpty()) WakeUp.class.wait();
        return items.removeFirst();
    }
    // endregion if

    public static void main(String[] args) throws InterruptedException {
        // region main
        Runnable reader = () -> {
            try {
                System.out.println("取到 " + takeWithIf());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            } catch (RuntimeException e) {
                System.out.println("取的时候抛出 " + e);
            }
        };
        new Thread(reader).start();
        new Thread(reader).start();
        Thread.sleep(200);
        synchronized (WakeUp.class) {
            items.addLast("甲");
            WakeUp.class.notifyAll();
        }
        // endregion main
    }
}
