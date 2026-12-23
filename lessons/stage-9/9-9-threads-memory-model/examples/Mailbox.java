import java.util.ArrayDeque;
import java.util.Deque;
import java.util.concurrent.locks.Condition;
import java.util.concurrent.locks.ReentrantLock;

/** 容量有限的信箱：满了放不进，空了取不到。wait/notifyAll 和 Condition 各写一遍。 */
public class Mailbox {
    // region monitor
    static class MonitorBox {
        private final Deque<String> items = new ArrayDeque<>();
        private final int capacity;

        MonitorBox(int capacity) {
            this.capacity = capacity;
        }

        synchronized void put(String item) throws InterruptedException {
            while (items.size() == capacity) wait();
            items.addLast(item);
            notifyAll();
        }

        synchronized String take() throws InterruptedException {
            while (items.isEmpty()) wait();
            String item = items.removeFirst();
            notifyAll();
            return item;
        }
    }
    // endregion monitor

    // region condition
    static class ConditionBox {
        private final Deque<String> items = new ArrayDeque<>();
        private final int capacity;
        private final ReentrantLock lock = new ReentrantLock();
        private final Condition notFull = lock.newCondition();
        private final Condition notEmpty = lock.newCondition();

        ConditionBox(int capacity) {
            this.capacity = capacity;
        }

        void put(String item) throws InterruptedException {
            lock.lock();
            try {
                while (items.size() == capacity) notFull.await();
                items.addLast(item);
                notEmpty.signal();
            } finally {
                lock.unlock();
            }
        }

        String take() throws InterruptedException {
            lock.lock();
            try {
                while (items.isEmpty()) notEmpty.await();
                String item = items.removeFirst();
                notFull.signal();
                return item;
            } finally {
                lock.unlock();
            }
        }
    }
    // endregion condition

    public static void main(String[] args) throws InterruptedException {
        // region main
        MonitorBox box = new MonitorBox(1);
        Thread reader = new Thread(() -> {
            try {
                for (int i = 0; i < 3; i++) System.out.println("取到 " + box.take());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        });
        reader.start();
        Thread.sleep(100);
        System.out.println("信箱是空的，取信的线程：" + reader.getState());
        for (String item : new String[] {"甲", "乙", "丙"}) box.put(item);
        reader.join();
        // endregion main

        ConditionBox other = new ConditionBox(2);
        other.put("丁");
        System.out.println("Condition 版取到 " + other.take());
    }
}
