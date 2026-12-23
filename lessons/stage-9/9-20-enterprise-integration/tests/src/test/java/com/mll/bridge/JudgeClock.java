package com.mll.bridge;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;

/** 可以拨快的时钟：平时跟着真实时间走，判题要看过期、退避、熔断时直接往前拨。 */
final class JudgeClock extends Clock {
    private volatile Duration offset = Duration.ZERO;

    void set(Duration offset) {
        this.offset = offset;
    }

    void advance(Duration step) {
        offset = offset.plus(step);
    }

    @Override
    public Instant instant() {
        return Instant.now().plus(offset);
    }

    @Override
    public ZoneId getZone() {
        return ZoneOffset.UTC;
    }

    @Override
    public Clock withZone(ZoneId zone) {
        return this;
    }
}
