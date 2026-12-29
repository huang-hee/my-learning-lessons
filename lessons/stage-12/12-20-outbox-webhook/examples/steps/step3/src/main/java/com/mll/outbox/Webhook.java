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

    // #region 签名
    /** 签的是「时间戳.正文」，正文是要发出去的那份字节。 */
    public String sign(String keyId, String timestamp, byte[] body) {
        SecretKeySpec key = keys.get(keyId);
        if (key == null) throw new IllegalArgumentException("没有这把密钥：" + keyId);
        return PREFIX + HexFormat.of().formatHex(mac(key, timestamp, body));
    }

    private static byte[] mac(SecretKeySpec key, String timestamp, byte[] body) {
        try {
            Mac mac = Mac.getInstance(ALGORITHM);
            mac.init(key);
            mac.update((timestamp + ".").getBytes(StandardCharsets.UTF_8));
            return mac.doFinal(body);
        } catch (GeneralSecurityException error) {
            throw new IllegalStateException("无法计算 Webhook 签名", error);
        }
    }
    // #endregion 签名

    // #region 验签
    /** 三个字符串来自请求头，可能没有，也可能是任何内容。不对就返回 false，不抛异常。 */
    public boolean verify(String keyId, String timestamp, String signature, byte[] body, long now) {
        if (keyId == null || timestamp == null || signature == null) return false;
        SecretKeySpec key = keys.get(keyId);
        if (key == null || !timestamp.matches("[0-9]{1,12}") || !signature.startsWith(PREFIX)) return false;
        if (Math.abs(now - Long.parseLong(timestamp)) > WINDOW_SECONDS) return false;
        byte[] provided;
        try {
            provided = HexFormat.of().parseHex(signature.substring(PREFIX.length()));
        } catch (IllegalArgumentException malformed) {
            return false;
        }
        return MessageDigest.isEqual(mac(key, timestamp, body), provided);
    }
    // #endregion 验签
}
