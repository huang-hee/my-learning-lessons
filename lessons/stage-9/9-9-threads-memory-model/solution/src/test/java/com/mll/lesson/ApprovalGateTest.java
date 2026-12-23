package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.time.Duration;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;

@Timeout(value = 5, unit = TimeUnit.SECONDS, threadMode = Timeout.ThreadMode.SEPARATE_THREAD)
class ApprovalGateTest {
    @Test
    void wakesEveryWaiter() throws Exception {
        ApprovalGate gate = new ApprovalGate();
        Together.run(4, index -> {
            if (index == 0) {
                Thread.sleep(100);
                gate.decide(Decision.APPROVED);
            } else {
                assertEquals(Decision.APPROVED, gate.awaitDecision(Duration.ofSeconds(3)));
            }
        });
    }

    @Test
    void expires() throws Exception {
        assertEquals(Decision.EXPIRED, new ApprovalGate().awaitDecision(Duration.ofMillis(50)));
    }

    @Test
    void stopsWhenInterrupted() {
        ApprovalGate gate = new ApprovalGate();
        Thread.currentThread().interrupt();
        assertThrows(
                InterruptedException.class, () -> gate.awaitDecision(Duration.ofSeconds(3)));
    }
}
