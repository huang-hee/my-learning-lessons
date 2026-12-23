package com.mll.bridge;

// region imports
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Clock;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
// endregion imports

/** 检查回调是不是企业系统发来的，是不是刚发的。 */
@Component
public class WebhookVerifier {
    private static final String ALGORITHM = "HmacSHA256";

    private final BridgeProperties.Webhook settings;
    private final Clock clock;

    WebhookVerifier(BridgeProperties settings, Clock clock) {
        this.settings = settings.webhook();
        this.clock = clock;
    }

    // region verify
    /** 签名不对或者时间差太多时抛出 401。body 是收到的原始字节。 */
    public void verify(String timestamp, String signature, byte[] body) {
        if (timestamp == null || signature == null
                || !timestamp.matches("[0-9]{1,12}")) {
            throw invalidSignature();
        }
        byte[] expected = sign(timestamp, body).getBytes(StandardCharsets.UTF_8);
        byte[] given = signature.getBytes(StandardCharsets.UTF_8);
        if (!MessageDigest.isEqual(expected, given)) throw invalidSignature();

        long now = clock.instant().getEpochSecond();
        long difference = Math.abs(now - Long.parseLong(timestamp));
        if (difference > settings.window().toSeconds()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED,
                    "timestamp_out_of_window", "时间戳和现在差得太多");
        }
    }
    // endregion verify

    // region sign
    /** sha256= 加上 HMAC-SHA256(密钥, 时间戳 + "." + 原始请求体) 的十六进制。 */
    private String sign(String timestamp, byte[] body) {
        try {
            Mac mac = Mac.getInstance(ALGORITHM);
            mac.init(new SecretKeySpec(
                    settings.secret().value().getBytes(StandardCharsets.UTF_8),
                    ALGORITHM));
            mac.update((timestamp + ".").getBytes(StandardCharsets.UTF_8));
            return "sha256=" + HexFormat.of().formatHex(mac.doFinal(body));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }
    // endregion sign

    private static ApiException invalidSignature() {
        return new ApiException(
                HttpStatus.UNAUTHORIZED, "invalid_signature", "签名不对");
    }
}
