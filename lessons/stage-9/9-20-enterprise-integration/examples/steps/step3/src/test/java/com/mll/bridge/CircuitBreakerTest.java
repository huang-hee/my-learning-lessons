package com.mll.bridge;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.time.Duration;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** 连着失败 3 次就断开 10 秒。不用启动应用，时间由测试拨动。 */
class CircuitBreakerTest {
    private final TestClock clock = new TestClock();
    private CircuitBreaker breaker;

    @BeforeEach
    void create() {
        breaker = new CircuitBreaker(TestClock.SETTINGS, clock);
    }

    private void fail(int times) {
        for (int i = 0; i < times; i++) breaker.failed();
    }

    // region breaker-test
    @Test
    void opensAfterThreeFailuresInARow() {
        fail(2);
        breaker.succeeded();
        fail(2);
        assertTrue(breaker.allows(), "中间成功过一次，重新开始数");
        fail(1);
        assertFalse(breaker.allows(), "连着失败了 3 次");
    }

    @Test
    void failedProbeOpensAgain() {
        fail(3);
        clock.advance(Duration.ofSeconds(10));
        assertTrue(breaker.allows(), "10 秒到了，放一次");
        assertTrue(breaker.probing(), "还没成功过，这一次是探测");
        fail(1);
        assertFalse(breaker.allows(), "探测失败，再断开 10 秒");
        clock.advance(Duration.ofSeconds(10));
        breaker.succeeded();
        fail(2);
        assertTrue(breaker.allows(), "探测成功以后，重新开始数");
        assertFalse(breaker.probing(), "已经合上，不是探测");
    }

    @Test
    void waitsLongerWhileTheKeyIsRejected() {
        breaker.keyRejected();
        clock.advance(Duration.ofSeconds(10));
        assertTrue(breaker.allows(), "第一次等 10 秒");
        breaker.keyRejected();
        clock.advance(Duration.ofSeconds(19));
        assertFalse(breaker.allows(), "第二次等 20 秒");
        clock.advance(Duration.ofSeconds(1));
        breaker.succeeded();
        assertFalse(breaker.waitingForKey(), "密钥换好了");
    }
    // endregion breaker-test
}
