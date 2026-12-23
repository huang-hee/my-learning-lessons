package com.mll.bridge;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.UUID;

/** 停着不走的时钟，要往前走就调用 advance。 */
final class TestClock extends Clock {
    /** 测试用的配置，密钥每次现生成。 */
    static final BridgeProperties SETTINGS = new BridgeProperties(
            Duration.ofHours(48),
            false,
            new BridgeProperties.Idp("http://127.0.0.1:9", "workbench", secret()),
            new BridgeProperties.Enterprise(
                    "http://127.0.0.1:9", secret(), Duration.ofSeconds(1),
                    4, Duration.ofHours(24),
                    Duration.ofSeconds(1), 3, Duration.ofSeconds(10), Duration.ofMinutes(10)),
            new BridgeProperties.Webhook(secret(), Duration.ofMinutes(5)));

    private Instant now = Instant.parse("2026-01-05T09:00:00Z");

    static Secret secret() {
        return new Secret(UUID.randomUUID().toString());
    }

    void advance(Duration step) {
        now = now.plus(step);
    }

    @Override
    public Instant instant() {
        return now;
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
