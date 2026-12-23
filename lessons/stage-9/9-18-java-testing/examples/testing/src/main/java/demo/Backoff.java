package demo;

import java.time.Duration;

/** 第几次重试前等多久：1、2、4……秒，最多 30 秒。 */
public final class Backoff {
    private Backoff() {}

    public static Duration delay(int attempt) {
        if (attempt < 1) throw new IllegalArgumentException("attempt 从 1 开始");
        return Duration.ofSeconds(Math.min(30, 1L << Math.min(attempt - 1, 10)));
    }
}
