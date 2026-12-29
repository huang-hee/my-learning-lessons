import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.locks.ReentrantLock;

/** 甲公司的授权服务器要 1 秒才回答，看乙公司要等多久。运行：java examples/LockScope.java */
public class LockScope {
    interface Tokens {
        String tokenFor(String tenant) throws InterruptedException;
    }

    static final AtomicInteger EXCHANGES = new AtomicInteger();

    /** 模拟向授权服务器换令牌：甲公司的慢，乙公司的快。 */
    static String exchange(String tenant) throws InterruptedException {
        EXCHANGES.incrementAndGet();
        Thread.sleep(tenant.equals("甲") ? 1000 : 20);
        return tenant + " 的令牌";
    }

    // #region global
    /** 一把锁管所有租户：等网络的时候也拿着它。 */
    static class GlobalLock implements Tokens {
        private final ConcurrentMap<String, String> cache = new ConcurrentHashMap<>();

        @Override
        public synchronized String tokenFor(String tenant) throws InterruptedException {
            String cached = cache.get(tenant);
            if (cached != null) return cached;
            String fresh = exchange(tenant);
            cache.put(tenant, fresh);
            return fresh;
        }
    }
    // #endregion global

    // #region no-lock
    /** 不加锁：谁也不等谁，但是会一起去换。 */
    static class NoLock implements Tokens {
        private final ConcurrentMap<String, String> cache = new ConcurrentHashMap<>();

        @Override
        public String tokenFor(String tenant) throws InterruptedException {
            String cached = cache.get(tenant);
            if (cached != null) return cached;
            String fresh = exchange(tenant);
            cache.put(tenant, fresh);
            return fresh;
        }
    }
    // #endregion no-lock

    // #region per-tenant
    /** 每个租户一把锁：先不加锁看缓存，没有才排队，排到以后再看一次。 */
    static class LockPerTenant implements Tokens {
        private final ConcurrentMap<String, String> cache = new ConcurrentHashMap<>();
        private final ConcurrentMap<String, ReentrantLock> locks = new ConcurrentHashMap<>();

        @Override
        public String tokenFor(String tenant) throws InterruptedException {
            String cached = cache.get(tenant);
            if (cached != null) return cached;
            var lock = locks.computeIfAbsent(tenant, any -> new ReentrantLock());
            lock.lockInterruptibly();
            try {
                cached = cache.get(tenant);
                if (cached != null) return cached;
                String fresh = exchange(tenant);
                cache.put(tenant, fresh);
                return fresh;
            } finally {
                lock.unlock();
            }
        }
    }
    // #endregion per-tenant

    // #region measure
    static void measure(String name, Tokens tokens) throws InterruptedException {
        tokens.tokenFor("乙");
        EXCHANGES.set(0);
        var started = new CountDownLatch(8);
        Thread[] waiting = new Thread[8];
        for (int i = 0; i < waiting.length; i++) {
            waiting[i] = Thread.ofVirtual().start(() -> {
                started.countDown();
                try {
                    tokens.tokenFor("甲");
                } catch (InterruptedException stopped) {
                    Thread.currentThread().interrupt();
                }
            });
        }
        started.await();
        Thread.sleep(100);
        long before = System.nanoTime();
        tokens.tokenFor("乙");
        long millis = (System.nanoTime() - before) / 1_000_000;
        for (Thread thread : waiting) thread.join();
        System.out.println(name + "：乙取缓存里的令牌等了 " + millis + " 毫秒，甲的 8 个请求换了 "
                + EXCHANGES.get() + " 次令牌");
    }
    // #endregion measure

    public static void main(String[] args) throws InterruptedException {
        measure("一把锁管所有租户", new GlobalLock());
        measure("不加锁　　　　　", new NoLock());
        measure("每个租户一把锁　", new LockPerTenant());
    }
}
