package com.mll.outbox;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.DateTimeException;
import java.time.Instant;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

public final class Webhook {
  private static final String ALGORITHM = "HmacSHA256";
  private static final String PREFIX = "sha256=";
  private static final long WINDOW_SECONDS = 300;
  private static final HexFormat HEX = HexFormat.of();
  private final SecretKeySpec key;

  public Webhook(byte[] sharedSecret) {
    key = new SecretKeySpec(sharedSecret, ALGORITHM);
  }

  // #region 签名
  public String sign(String timestamp, byte[] body) {
    return PREFIX + HEX.formatHex(mac(timestamp, body));
  }

  private byte[] mac(String timestamp, byte[] body) {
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
  public boolean verify(String timestamp, String signature, byte[] body, long now) {
    if (timestamp == null || signature == null || !signature.startsWith(PREFIX)
        || signature.length() != PREFIX.length() + 64) return false;

    try {
      Instant sentAt = Instant.ofEpochSecond(Long.parseLong(timestamp));
      Instant receivedAt = Instant.ofEpochSecond(now);
      if (sentAt.isBefore(receivedAt.minusSeconds(WINDOW_SECONDS))
          || sentAt.isAfter(receivedAt.plusSeconds(WINDOW_SECONDS))) return false;

      byte[] provided = HEX.parseHex(signature.substring(PREFIX.length()));
      return MessageDigest.isEqual(mac(timestamp, body), provided);
    } catch (IllegalArgumentException | DateTimeException error) {
      return false;
    }
  }
  // #endregion 验签
}
