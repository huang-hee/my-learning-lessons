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
    return "";
  }
  // #endregion 签名

  // #region 验签
  public boolean verify(String timestamp, String signature, byte[] body, long now) {
    return false;
  }
  // #endregion 验签
}
