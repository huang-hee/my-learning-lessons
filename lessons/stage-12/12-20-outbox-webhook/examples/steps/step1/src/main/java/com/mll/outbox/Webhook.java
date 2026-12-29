package com.mll.outbox;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.Map;
import java.util.stream.Collectors;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** 签名和验签。发送方和接收方各有一个，手里的密钥可以不一样多。 */
public final class Webhook {
    private static final String ALGORITHM = "HmacSHA256";
    private static final String PREFIX = "sha256=";
    private static final long WINDOW_SECONDS = 300;

    private final Map<String, SecretKeySpec> keys;

    /** keys：密钥编号 → 密钥。换密钥期间会有两把。 */
    public Webhook(Map<String, byte[]> keys) {
        this.keys = keys.entrySet().stream().collect(Collectors.toUnmodifiableMap(
                Map.Entry::getKey, each -> new SecretKeySpec(each.getValue(), ALGORITHM)));
    }

    /** 签的是「时间戳.正文」，正文是要发出去的那份字节。 */
    public String sign(String keyId, String timestamp, byte[] body) {
        // TODO 第 2 步：用 keyId 对应的密钥算 HMAC
        throw new UnsupportedOperationException("第 2 步：还没有写 sign");
    }

    /** 三个字符串来自请求头，可能没有，也可能是任何内容。不对就返回 false，不抛异常。 */
    public boolean verify(String keyId, String timestamp, String signature, byte[] body, long now) {
        // TODO 第 2 步：核对密钥编号、时间窗和签名
        throw new UnsupportedOperationException("第 2 步：还没有写 verify");
    }
}
