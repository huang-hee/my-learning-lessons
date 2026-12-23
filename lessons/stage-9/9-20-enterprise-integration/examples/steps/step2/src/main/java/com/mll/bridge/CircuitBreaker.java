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

    /** 现在能不能调用。断开的时间过了就能，那一次就是探测。 */
    public synchronized boolean allows() {
        // TODO 第 3 步：断开的时候返回 false
        return true;
    }

    /** 上一次断开以后还没成功过：这时放出去的调用是探测。 */
    public synchronized boolean probing() {
        // TODO 第 3 步
        return false;
    }

    /** 最近一次调用没成功。 */
    public synchronized boolean lastFailed() {
        // TODO 第 3 步
        return false;
    }

    /** 对方有回应，重新开始数。 */
    public synchronized void succeeded() {
        // TODO 第 3 步
    }

    /** 又失败一次。次数够了就断开。 */
    public synchronized void failed() {
        // TODO 第 3 步
    }

    /** 对方说了等多久再来：不用攒够次数，马上断开这么久，最多 max-pause。 */
    public synchronized void pause(Duration wait) {
        // TODO 第 3 步
    }

    /** 对方不认密钥，马上再问也一样：从 breaker-open 开始，每次加倍。 */
    public synchronized void keyRejected() {
        // TODO 第 3 步
    }

    /** 对方不认密钥，到现在还没好。 */
    public synchronized boolean waitingForKey() {
        // TODO 第 3 步
        return false;
    }
}
