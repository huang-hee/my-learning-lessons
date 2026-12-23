/** 两个线程按相反的顺序拿两把锁，谁也走不下去。用 Ctrl+C 结束，忘了的话两分钟后自己退出。 */
public class Deadlock {
    // region account
    static class Account {
        final String id;
        long balance;

        Account(String id, long balance) {
            this.id = id;
            this.balance = balance;
        }
    }

    static void transfer(Account from, Account to, long amount) {
        synchronized (from) {
            pause();
            synchronized (to) {
                from.balance -= amount;
                to.balance += amount;
            }
        }
    }
    // endregion account

    /** 拿到第一把锁后停一下，让另一个线程也拿到它的第一把锁。 */
    static void pause() {
        try {
            Thread.sleep(100);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    public static void main(String[] args) throws InterruptedException {
        // region main
        Account a = new Account("a", 100);
        Account b = new Account("b", 100);
        new Thread(() -> transfer(a, b, 10), "a-to-b").start();
        new Thread(() -> transfer(b, a, 20), "b-to-a").start();
        System.out.println("进程号 " + ProcessHandle.current().pid());
        // endregion main

        Thread.sleep(120_000);
        System.exit(0);
    }
}
