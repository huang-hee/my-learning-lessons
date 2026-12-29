package com.mll.outbox;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.InetAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** 你自己的测试，用 mvn -q test 运行。判题不看它，可以随意增减。 */
class OutboxTest {
    private static final long NOW = 1_800_000_000L;
    private static final Event EVENT = new Event("evt-1", "WO-1", "INC-1", "APPROVED");

    @TempDir
    Path directory;

    private Enterprise enterprise;
    private Webhook webhook;
    private Receiver receiver;

    @BeforeEach
    void open() throws Exception {
        enterprise = new Enterprise(directory.resolve("enterprise.sqlite"), new RetryPolicy(() -> 0));
        webhook = new Webhook(Map.of("k1", "secret".getBytes(StandardCharsets.UTF_8)));
        receiver = new Receiver(directory.resolve("workbench.sqlite"), webhook);
    }

    @Test
    void savesBothOrNothing() throws Exception {
        enterprise.approve(EVENT, NOW);
        assertEquals("pending", enterprise.delivery("evt-1").status());
        assertThrows(Exception.class,
                () -> enterprise.approve(new Event("evt-1", "WO-2", "INC-2", "APPROVED"), NOW));
        assertEquals(null, enterprise.decision("INC-2"));
    }

    @Test
    void signatureCoversTheBody() {
        byte[] body = "{ }".getBytes(StandardCharsets.UTF_8);
        String signature = webhook.sign("k1", "" + NOW, body);
        assertTrue(webhook.verify("k1", "" + NOW, signature, body, NOW));
        assertFalse(webhook.verify("k1", "" + NOW, signature, "{}".getBytes(StandardCharsets.UTF_8), NOW));
    }

    @Test
    void appliesOnce() throws Exception {
        byte[] body = EVENT.toBody();
        String signature = webhook.sign("k1", "" + NOW, body);
        assertEquals(202, receiver.receive("k1", "" + NOW, signature, body, NOW));
        assertEquals(200, receiver.receive("k1", "" + NOW, signature, body, NOW));
        assertEquals(1, receiver.appliedCount("WO-1"));
    }

    @Test
    void givesUpOnPermanentErrors() {
        var policy = new RetryPolicy(() -> 0);
        assertEquals("pending", policy.after(1, new Enterprise.Reply(503, null), NOW).status());
        assertEquals("dead_letter", policy.after(1, new Enterprise.Reply(400, null), NOW).status());
    }

    @Test
    void refusesInnerAddresses() {
        var policy = new TargetPolicy(host -> List.of(InetAddress.getByName("192.168.1.8")));
        assertThrows(Exception.class, () -> policy.check(URI.create("https://hooks.example.com/")));
    }
}
