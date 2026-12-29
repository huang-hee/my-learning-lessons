package com.mll.lesson;

import java.time.Clock;
import java.util.concurrent.Callable;
import java.util.concurrent.Semaphore;

/** 用一个名额的信号量当锁：等的时候让出载体线程，也能被中断。 */
public class TokenCache {
    private final Callable<Token> fetch;
    private final Clock clock;
    private final Semaphore turn = new Semaphore(1);
    private Token current;

    public TokenCache(Callable<Token> fetch, Clock clock) {
        this.fetch = fetch;
        this.clock = clock;
    }

    public String get() throws Exception {
        turn.acquire();
        try {
            if (current != null && clock.instant().isBefore(current.expiresAt())) return current.value();
            current = fetch.call();
            return current.value();
        } finally {
            turn.release();
        }
    }
}
