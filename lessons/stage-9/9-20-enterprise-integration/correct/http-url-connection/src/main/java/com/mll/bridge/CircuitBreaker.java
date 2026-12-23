package com.mll.bridge;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import org.springframework.stereotype.Component;

/** 三个状态写明白的熔断器。 */
@Component
public class CircuitBreaker {
    private enum Phase { CLOSED, OPEN, HALF_OPEN }

    private final BridgeProperties.Enterprise settings;
    private final Clock clock;
    private Phase phase = Phase.CLOSED;
    private int inARow;
    private Instant reopenAt;
    private int rejections;

    CircuitBreaker(BridgeProperties settings, Clock clock) {
        this.settings = settings.enterprise();
        this.clock = clock;
    }

    public synchronized boolean allows() {
        if (phase == Phase.OPEN && !clock.instant().isBefore(reopenAt)) phase = Phase.HALF_OPEN;
        return phase != Phase.OPEN;
    }

    public synchronized boolean probing() {
        return phase == Phase.HALF_OPEN;
    }

    public synchronized void succeeded() {
        phase = Phase.CLOSED;
        inARow = 0;
        rejections = 0;
    }

    public synchronized void failed() {
        inARow++;
        if (phase == Phase.HALF_OPEN || inARow >= settings.breakerFailures()) {
            open(settings.breakerOpen());
        }
    }

    public synchronized boolean lastFailed() {
        return inARow > 0;
    }

    public synchronized void pause(Duration wait) {
        inARow++;
        open(wait);
    }

    public synchronized void keyRejected() {
        double wait = settings.breakerOpen().toMillis() * Math.pow(2, rejections++);
        pause(Duration.ofMillis((long) Math.min(wait, settings.maxPause().toMillis())));
    }

    public synchronized boolean waitingForKey() {
        return rejections > 0;
    }

    private void open(Duration wait) {
        phase = Phase.OPEN;
        reopenAt = clock.instant().plus(wait.compareTo(settings.maxPause()) > 0 ? settings.maxPause() : wait);
    }
}
