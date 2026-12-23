package com.mll.bridge;

// region imports
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import org.springframework.stereotype.Component;
// endregion imports

/** 熔断器：企业系统连着失败几次，就先不去打扰它。 */
@Component
public class CircuitBreaker {
    private final BridgeProperties.Enterprise settings;
    private final Clock clock;

    CircuitBreaker(BridgeProperties settings, Clock clock) {
        this.settings = settings.enterprise();
        this.clock = clock;
    }

    // region breaker
    private int failures;
    private Instant openUntil = Instant.MIN;

    /** 现在能不能调用。断开的时间过了就能，那一次就是探测。 */
    public synchronized boolean allows() {
        return !clock.instant().isBefore(openUntil);
    }

    /** 上一次断开以后还没成功过：这时放出去的调用是探测。 */
    public synchronized boolean probing() {
        return failures >= settings.breakerFailures();
    }

    /** 最近一次调用没成功。 */
    public synchronized boolean lastFailed() {
        return failures > 0;
    }

    /** 对方有回应，重新开始数。 */
    public synchronized void succeeded() {
        failures = 0;
        rejections = 0;
    }

    /** 又失败一次。次数够了就断开；探测失败时次数本来就够，会接着断开。 */
    public synchronized void failed() {
        failures++;
        if (probing()) openUntil = clock.instant().plus(settings.breakerOpen());
    }
    // endregion breaker

    // region pause
    private int rejections;

    /** 对方说了等多久再来：不用攒够次数，马上断开这么久，最多 max-pause。 */
    public synchronized void pause(Duration wait) {
        failures = Math.max(failures + 1, settings.breakerFailures());
        Duration most = settings.maxPause();
        openUntil = clock.instant().plus(wait.compareTo(most) < 0 ? wait : most);
    }

    /** 对方不认密钥，马上再问也一样：从 breaker-open 开始，每次加倍。 */
    public synchronized void keyRejected() {
        pause(settings.breakerOpen().multipliedBy(1L << Math.min(rejections, 20)));
        rejections++;
    }

    /** 对方不认密钥，到现在还没好。 */
    public synchronized boolean waitingForKey() {
        return rejections > 0;
    }
    // endregion pause
}
