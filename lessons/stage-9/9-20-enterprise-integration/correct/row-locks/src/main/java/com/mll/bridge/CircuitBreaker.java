package com.mll.bridge;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import org.springframework.stereotype.Component;

/** 熔断器：企业系统连着失败几次，就先不去打扰它。 */
@Component
public class CircuitBreaker {
    private final BridgeProperties.Enterprise settings;
    private final Clock clock;

    CircuitBreaker(BridgeProperties settings, Clock clock) {
        this.settings = settings.enterprise();
        this.clock = clock;
    }

    private record State(int failures, Instant until, int rejections) {}

    private final java.util.concurrent.atomic.AtomicReference<State> state =
            new java.util.concurrent.atomic.AtomicReference<>(new State(0, null, 0));

    public boolean allows() {
        Instant until = state.get().until();
        return until == null || !until.isAfter(clock.instant());
    }

    /** 断开过，时间到了，还没成功过。 */
    public boolean probing() {
        return state.get().until() != null;
    }

    public void succeeded() {
        state.set(new State(0, null, 0));
    }

    public void failed() {
        state.updateAndGet(old -> {
            int n = old.failures() + 1;
            return new State(n, n < settings.breakerFailures() ? null : clock.instant().plus(settings.breakerOpen()),
                    old.rejections());
        });
    }

    public boolean lastFailed() {
        return state.get().failures() > 0;
    }

    public void pause(Duration wait) {
        state.updateAndGet(old -> stopped(old, wait, old.rejections()));
    }

    public void keyRejected() {
        state.updateAndGet(old -> {
            Duration wait = settings.breakerOpen();
            for (int i = 0; i < old.rejections() && wait.compareTo(settings.maxPause()) < 0; i++) wait = wait.plus(wait);
            return stopped(old, wait, old.rejections() + 1);
        });
    }

    public boolean waitingForKey() {
        return state.get().rejections() > 0;
    }

    private State stopped(State old, Duration wait, int rejections) {
        long millis = Math.min(wait.toMillis(), settings.maxPause().toMillis());
        return new State(old.failures() + settings.breakerFailures(), clock.instant().plusMillis(millis), rejections);
    }
}
