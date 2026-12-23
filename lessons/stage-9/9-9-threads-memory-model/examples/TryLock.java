import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.locks.ReentrantLock;

/** 拿不到第二把锁就把第一把也放开，过一会儿重来，试够次数就放弃。 */
public class TryLock {
    static class Account {
        final ReentrantLock lock = new ReentrantLock();
        long balance = 1000;
    }

    // region transfer
    static boolean transfer(Account from, Account to, long amount) throws InterruptedException {
        for (int attempt = 0; attempt < 100; attempt++) {
            if (from.lock.tryLock(10, TimeUnit.MILLISECONDS)) {
                try {
                    if (to.lock.tryLock(10, TimeUnit.MILLISECONDS)) {
                        try {
                            from.balance -= amount;
                            to.balance += amount;
                            return true;
                        } finally {
                            to.lock.unlock();
                        }
                    }
                } finally {
                    from.lock.unlock();
                }
            }
        }
        return false; // 一直没拿齐两把锁，由调用方决定怎么办
    }
    // endregion transfer

    static Thread repeat(Account from, Account to, AtomicInteger done) {
        Thread thread = new Thread(() -> {
            try {
                while (done.get() < 200 && transfer(from, to, 1)) done.incrementAndGet();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        });
        thread.start();
        return thread;
    }

    public static void main(String[] args) throws InterruptedException {
        Account a = new Account();
        Account b = new Account();
        AtomicInteger there = new AtomicInteger();
        AtomicInteger back = new AtomicInteger();
        long begin = System.nanoTime();
        Thread first = repeat(a, b, there);
        Thread second = repeat(b, a, back);
        first.join();
        second.join();
        System.out.println("a 转给 b 成功 " + there + " 次，b 转给 a 成功 " + back + " 次");
        System.out.println("两个账户一共 " + (a.balance + b.balance));
        System.out.println("用了 " + (System.nanoTime() - begin) / 1_000_000 + " 毫秒");
    }
}
