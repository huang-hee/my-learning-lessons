package com.mll.bridge;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;

class WebhookVerifierTest {
    private final TestClock clock = new TestClock();
    private final WebhookVerifier verifier = new WebhookVerifier(TestClock.SETTINGS, clock);
    private final byte[] body = "{\"eventId\":\"ent_1\"}".getBytes(StandardCharsets.UTF_8);
    private final String sentAt = String.valueOf(clock.instant().getEpochSecond());

    /** 按规格另写一遍，不调用被测的代码，这样两边错在一处时才看得出来。 */
    private String sign(String timestamp, byte[] body) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        byte[] key = TestClock.SETTINGS.webhook().secret().value().getBytes(StandardCharsets.UTF_8);
        mac.init(new SecretKeySpec(key, "HmacSHA256"));
        mac.update((timestamp + ".").getBytes(StandardCharsets.UTF_8));
        return "sha256=" + HexFormat.of().formatHex(mac.doFinal(body));
    }

    private String refusal(String timestamp, String signature, byte[] body) {
        ApiException e = assertThrows(
                ApiException.class, () -> verifier.verify(timestamp, signature, body));
        return e.body().error().code();
    }

    // region verifier-test
    @Test
    void acceptsWhatTheEnterpriseSigned() throws Exception {
        String signature = sign(sentAt, body);
        assertDoesNotThrow(() -> verifier.verify(sentAt, signature, body));
        clock.advance(Duration.ofMinutes(5));
        assertDoesNotThrow(() -> verifier.verify(sentAt, signature, body));
        clock.advance(Duration.ofSeconds(1));
        assertEquals("timestamp_out_of_window", refusal(sentAt, signature, body));
    }

    @Test
    void refusesAnythingElse() throws Exception {
        String signature = sign(sentAt, body);
        assertEquals("invalid_signature", refusal(sentAt, signature, new byte[0]));
        assertEquals("invalid_signature", refusal(sentAt + "0", signature, body));
        assertEquals("invalid_signature", refusal(null, null, body));
    }
    // endregion verifier-test
}
