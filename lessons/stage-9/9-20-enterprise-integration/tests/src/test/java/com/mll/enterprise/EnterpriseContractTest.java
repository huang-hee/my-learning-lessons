package com.mll.enterprise;

import static org.junit.jupiter.api.Assertions.*;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.util.Base64;
import java.util.regex.Pattern;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

class EnterpriseContractTest {
  private static final HttpClient CLIENT = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).build();
  private static Process server;
  private static String base;

  @BeforeAll
  static void startServer() throws Exception {
    String classes = System.getProperty("solutionClasses");
    assertNotNull(classes, "判题必须先编译 solution 并传入 solutionClasses");
    int port;
    try (ServerSocket socket = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) {
      port = socket.getLocalPort();
    }
    ProcessBuilder builder = new ProcessBuilder("java", "-cp", classes, "com.mll.enterprise.Main");
    builder.redirectErrorStream(true);
    builder.environment().put("HOST", "127.0.0.1");
    builder.environment().put("PORT", Integer.toString(port));
    server = builder.start();
    base = "http://127.0.0.1:" + port;
    for (int i = 0; i < 40 && server.isAlive(); i++) {
      try {
        if (request("GET", "/healthz", null).statusCode() == 200 && server.isAlive()) return;
      } catch (java.io.IOException ignored) {
        // 服务可能还在启动。
      }
      Thread.sleep(50);
    }
    fail("企业集成服务未能启动");
  }

  @AfterAll
  static void stopServer() { if (server != null) server.destroy(); }

  @Test void oauthBindsRedirectAndDoesNotConsumeOnInvalidExchange() throws Exception {
    HttpResponse<String> openRedirect = request("GET", "/oauth/authorize?client_id=lesson-web&redirect_uri=http%3A%2F%2Fevil.test%2Fcb", null);
    assertEquals(400, openRedirect.statusCode());
    assertNull(openRedirect.headers().firstValue("Location").orElse(null));

    String verifier = "lesson-verifier";
    String challenge = Base64.getUrlEncoder().withoutPadding().encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.UTF_8)));
    String redirect = "http://127.0.0.1:4030/oauth/callback";
    HttpResponse<String> authorize = request("GET", "/oauth/authorize?client_id=lesson-web&response_type=code&redirect_uri=" + enc(redirect) + "&code_challenge=" + enc(challenge), null);
    assertEquals(302, authorize.statusCode());
    String location = authorize.headers().firstValue("Location").orElseThrow();
    String code = URI.create(location).getQuery().substring("code=".length());
    HttpResponse<String> wrongClient = form("grant_type=authorization_code&code=" + enc(code) + "&client_id=other&redirect_uri=" + enc(redirect) + "&code_verifier=" + enc(verifier));
    assertEquals(400, wrongClient.statusCode());
    HttpResponse<String> token = form("grant_type=authorization_code&code=" + enc(code) + "&client_id=lesson-web&redirect_uri=" + enc(redirect) + "&code_verifier=" + enc(verifier));
    assertEquals(200, token.statusCode());
    assertTrue(token.body().contains("access_token"));
    assertEquals(400, form("grant_type=authorization_code&code=" + enc(code) + "&client_id=lesson-web&redirect_uri=" + enc(redirect) + "&code_verifier=" + enc(verifier)).statusCode());
  }

  @Test void approvalIsIdempotentAndJsonEscapesValues() throws Exception {
    HttpResponse<String> first = request("POST", "/api/approvals", "{\"requested_by\":\"alice\",\"resource\":\"a\\\"b\"}", "Idempotency-Key", "approval-1");
    assertEquals(201, first.statusCode());
    assertTrue(first.body().contains("a\\\"b"));
    String id = Pattern.compile("\\\"id\\\":\\\"([^\\\"]+)\\\"").matcher(first.body()).results().findFirst().orElseThrow().group(1);
    HttpResponse<String> replay = request("POST", "/api/approvals", "{\"requested_by\":\"alice\",\"resource\":\"a\\\"b\"}", "Idempotency-Key", "approval-1");
    assertEquals(200, replay.statusCode());
    assertTrue(replay.body().contains("\"id\":\"" + id + "\""));
    assertEquals(200, request("POST", "/api/approvals/" + id + "/approve", "").statusCode());
    assertTrue(request("GET", "/api/approvals/" + id, null).body().contains("\"status\":\"approved\""));
  }

  @Test void webhookRequiresEventIdAndReportsDuplicates() throws Exception {
    assertEquals(400, request("POST", "/webhooks/events", "{}").statusCode());
    HttpResponse<String> first = webhook("evt-1", "{\"ok\":true}");
    HttpResponse<String> duplicate = webhook("evt-1", "{\"ok\":true}");
    assertEquals(202, first.statusCode());
    assertTrue(first.body().contains("\"duplicate\":false"));
    assertTrue(duplicate.body().contains("\"duplicate\":true"));
    assertTrue(first.headers().firstValue("X-Webhook-Signature").orElseThrow().startsWith("sha256="));
    assertEquals(401, request("POST", "/webhooks/events", "{\"ok\":false}", "X-Event-Id", "evt-2").statusCode());
  }


  @Test void idempotencyConflictAndApprovalStateTransitionAreRejected() throws Exception {
    HttpResponse<String> first = request("POST", "/api/approvals", "{\"requested_by\":\"alice\",\"resource\":\"one\"}", "Idempotency-Key", "approval-conflict");
    assertEquals(201, first.statusCode());
    assertEquals(409, request("POST", "/api/approvals", "{\"requested_by\":\"alice\",\"resource\":\"two\"}", "Idempotency-Key", "approval-conflict").statusCode());
    String id = Pattern.compile("\\\"id\\\":\\\"([^\\\"]+)\\\"").matcher(first.body()).results().findFirst().orElseThrow().group(1);
    assertEquals(200, request("POST", "/api/approvals/" + id + "/approve", "").statusCode());
    assertEquals(409, request("POST", "/api/approvals/" + id + "/approve", "").statusCode());
  }

  private static HttpResponse<String> webhook(String id, String body) throws Exception {
    String timestamp = Long.toString(Instant.now().getEpochSecond());
    String signature = hmac(timestamp + "." + body);
    return request("POST", "/webhooks/events", body, "X-Event-Id", id, "X-Webhook-Timestamp", timestamp, "X-Webhook-Signature", "sha256=" + signature);
  }
  private static String hmac(String value) throws Exception {
    Mac mac = Mac.getInstance("HmacSHA256");
    mac.init(new SecretKeySpec("lesson-secret".getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
    StringBuilder out = new StringBuilder();
    for (byte b : mac.doFinal(value.getBytes(StandardCharsets.UTF_8))) out.append("%02x".formatted(b & 0xff));
    return out.toString();
  }

  private static HttpResponse<String> form(String body) throws Exception { return request("POST", "/oauth/token", body, "Content-Type", "application/x-www-form-urlencoded"); }
  private static HttpResponse<String> request(String method, String path, String body, String... header) throws Exception {
    HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(base + path));
    if (header != null && header.length % 2 == 0) for (int i = 0; i < header.length; i += 2) builder.header(header[i], header[i + 1]);
    builder.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body));
    return CLIENT.send(builder.build(), HttpResponse.BodyHandlers.ofString());
  }
  private static String enc(String value) { return java.net.URLEncoder.encode(value, StandardCharsets.UTF_8); }
}
