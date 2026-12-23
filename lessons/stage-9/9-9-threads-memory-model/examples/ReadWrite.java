import java.util.concurrent.CountDownLatch;
import java.util.concurrent.locks.Lock;
import java.util.concurrent.locks.ReentrantLock;
import java.util.concurrent.locks.ReentrantReadWriteLock;
import java.util.concurrent.locks.StampedLock;

/** 读写锁：读和读可以同时进行，写要独占。 */
public class ReadWrite {
    // region read
    /** 八个线程各拿着锁读 50 毫秒，返回总共用了多久。 */
    static long eightReaders(Lock lock) throws InterruptedException {
        CountDownLatch done = new CountDownLatch(8);
        long begin = System.nanoTime();
        for (int i = 0; i < 8; i++) {
            new Thread(() -> {
                lock.lock();
                try {
                    Thread.sleep(50);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                } finally {
                    lock.unlock();
                    done.countDown();
                }
            }).start();
        }
        done.await();
        return (System.nanoTime() - begin) / 1_000_000;
    }
    // endregion read

    // region stamped
    static final StampedLock stamped = new StampedLock();
    static double x = 3;
    static double y = 4;

    static double distance() {
        long stamp = stamped.tryOptimisticRead();
        double cx = x;
        double cy = y;
        if (!stamped.validate(stamp)) { // 读的时候有人写过，改成老实加读锁
            stamp = stamped.readLock();
            try {
                cx = x;
                cy = y;
            } finally {
                stamped.unlockRead(stamp);
            }
        }
        return Math.sqrt(cx * cx + cy * cy);
    }
    // endregion stamped

    public static void main(String[] args) throws InterruptedException {
        System.out.println("普通锁：" + eightReaders(new ReentrantLock()) + " 毫秒");
        System.out.println("读锁：" + eightReaders(new ReentrantReadWriteLock().readLock()) + " 毫秒");
        System.out.println("乐观读：" + distance());

        // region upgrade
        ReentrantReadWriteLock lock = new ReentrantReadWriteLock();
        lock.readLock().lock();
        System.out.println("拿着读锁再要写锁：" + lock.writeLock().tryLock());
        // endregion upgrade
    }
}
