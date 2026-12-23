package com.mll.lesson;

import java.time.Clock;
import java.util.concurrent.Callable;
import java.util.concurrent.locks.ReentrantLock;

/** 全部工具共用的访问令牌。没有过期就直接用，过期了去换一个新的。 */
public class TokenCache {
    private final Callable<Token> fetch;
    private final Clock clock;
    // region lock-field
    private final ReentrantLock lock = new ReentrantLock();
    // endregion lock-field
    private Token current;

    /** @param fetch 向授权服务器换一个新令牌，可能要一两秒 */
    public TokenCache(Callable<Token> fetch, Clock clock) {
        this.fetch = fetch;
        this.clock = clock;
    }

    /** 很多线程会同时来取，过期时只能有一个去换，其余的等它换好。 */
    // region get
    public String get() throws Exception {
        lock.lockInterruptibly();
        try {
            if (current == null
                    || !clock.instant().isBefore(current.expiresAt())) {
                current = fetch.call();
            }
            return current.value();
        } finally {
            lock.unlock();
        }
    }
    // endregion get
}
