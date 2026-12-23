package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.Map;
import org.junit.jupiter.api.Test;

class UsageMeterTest {
    @Test
    void addsFromManyThreads() throws Exception {
        UsageMeter meter = new UsageMeter();
        Together.run(8, index -> {
            for (int i = 0; i < 10_000; i++) meter.add("s1", 10, 3);
        });
        assertEquals(new Usage(80_000, 800_000, 240_000), meter.snapshot().get("s1"));
    }

    @Test
    void snapshotDoesNotFollowLaterCalls() {
        UsageMeter meter = new UsageMeter();
        meter.add("s1", 10, 3);
        Map<String, Usage> before = meter.snapshot();
        meter.add("s1", 10, 3);
        assertEquals(new Usage(1, 10, 3), before.get("s1"));
    }
}
