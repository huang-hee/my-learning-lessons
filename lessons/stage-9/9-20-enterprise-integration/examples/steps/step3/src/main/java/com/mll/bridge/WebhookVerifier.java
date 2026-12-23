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

    /** 签名不对或者时间差太多时抛出 401。body 是收到的原始字节。 */
    public void verify(String timestamp, String signature, byte[] body) {
        // TODO 第 4 步：先比签名，再看时间差
        throw new ApiException(
                HttpStatus.NOT_IMPLEMENTED, "not_implemented", "第 4 步还没写");
    }

    // TODO 第 4 步：sha256= 加上 HMAC-SHA256(密钥, 时间戳 + "." + 原始请求体) 的十六进制

    private static ApiException invalidSignature() {
        return new ApiException(
                HttpStatus.UNAUTHORIZED, "invalid_signature", "签名不对");
    }
}
