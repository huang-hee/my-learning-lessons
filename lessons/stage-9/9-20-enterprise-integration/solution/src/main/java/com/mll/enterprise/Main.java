package com.mll.enterprise;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** 自包含的企业集成练习服务，不连接真实 IdP 或企业系统。 */
public final class Main {
  private static final Set<String> REGISTERED_REDIRECTS = Set.of(
      "http://127.0.0.1:4030/oauth/callback", "http://localhost:4030/oauth/callback");
  private static final Map<String, AuthorizationCode> codes = new ConcurrentHashMap<>();
  private static final Map<String, Approval> approvals = new ConcurrentHashMap<>();
  private static final Map<String, IdempotentApproval> idempotency = new ConcurrentHashMap<>();
  private static final Map<String, String> webhookEvents = new ConcurrentHashMap<>();
  private static final Object codeLock = new Object();
  private static final Object approvalLock = new Object();
  private static final long CODE_TTL_MS = 1000L * Long.parseLong(
      System.getenv().getOrDefault("AUTH_CODE_TTL_SECONDS", "60"));
  private static final long WEBHOOK_MAX_SKEW_SECONDS = 300;
  private static final String WEBHOOK_SECRET = System.getenv().getOrDefault("WEBHOOK_SECRET", "lesson-secret");

  private record AuthorizationCode(String clientId, String redirectUri, String challenge, long issuedAt) {}
  private record Approval(String id, String status, String requestedBy, String resource) {}
  private record IdempotentApproval(String bodyHash, String approvalId) {}

  public static void main(String[] args) throws IOException {
    int port = Integer.parseInt(System.getenv().getOrDefault("PORT", "4030"));
    HttpServer server = HttpServer.create(new InetSocketAddress(
        System.getenv().getOrDefault("HOST", "127.0.0.1"), port), 0);
    server.createContext("/healthz", Main::health);
    server.createContext("/oauth/authorize", Main::authorize);
    server.createContext("/oauth/token", Main::token);
    server.createContext("/api/approvals", Main::approval);
    server.createContext("/webhooks/events", Main::webhook);
    server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
    Runtime.getRuntime().addShutdownHook(new Thread(() -> server.stop(0)));
    server.start();
    System.out.println("企业集成示例已启动：http://" + server.getAddress().getHostString() + ":" + port);
  }

  private static void health(HttpExchange ex) throws IOException {
    if (!"GET".equals(ex.getRequestMethod())) { send(ex, 405, error("method_not_allowed")); return; }
    send(ex, 200, "{\"status\":\"ok\"}");
  }

  private static void authorize(HttpExchange ex) throws IOException {
    if (!"GET".equals(ex.getRequestMethod())) { send(ex, 405, error("method_not_allowed")); return; }
    Map<String, String> q = query(ex.getRequestURI());
    String client = q.getOrDefault("client_id", "");
    String redirect = q.getOrDefault("redirect_uri", "");
    if (!"lesson-web".equals(client) || !"code".equals(q.getOrDefault("response_type", "code"))
        || !REGISTERED_REDIRECTS.contains(redirect)) {
      send(ex, 400, error("invalid_request"));
      return;
    }
    String code = "code_" + UUID.randomUUID();
    codes.put(code, new AuthorizationCode(client, redirect, q.getOrDefault("code_challenge", ""), System.currentTimeMillis()));
    StringBuilder location = new StringBuilder(redirect).append(redirect.contains("?") ? '&' : '?')
        .append("code=").append(encode(code));
    if (q.containsKey("state")) location.append("&state=").append(encode(q.get("state")));
    ex.getResponseHeaders().set("Location", location.toString());
    ex.sendResponseHeaders(302, -1);
    ex.close();
  }

  private static void token(HttpExchange ex) throws IOException {
    if (!"POST".equals(ex.getRequestMethod())) { send(ex, 405, error("method_not_allowed")); return; }
    String tokenRaw; try { tokenRaw = read(ex); } catch (IOException e) { send(ex, 413, error("request_too_large")); return; }
    Map<String, String> body = form(tokenRaw);
    String code = body.getOrDefault("code", "");
    boolean exchanged = false;
    synchronized (codeLock) {
      AuthorizationCode issued = codes.get(code);
      if (issued != null && System.currentTimeMillis() - issued.issuedAt() <= CODE_TTL_MS
          && "authorization_code".equals(body.get("grant_type"))
          && issued.clientId().equals(body.get("client_id"))
          && issued.redirectUri().equals(body.get("redirect_uri"))
          && validVerifier(issued.challenge(), body.getOrDefault("code_verifier", ""))) {
        codes.remove(code);
        exchanged = true;
      } else if (issued != null && System.currentTimeMillis() - issued.issuedAt() > CODE_TTL_MS) {
        codes.remove(code);
      }
    }
    if (!exchanged) { send(ex, 400, error("invalid_grant")); return; }
    String token = "tok_" + UUID.randomUUID();
    send(ex, 200, "{\"access_token\":\"" + token + "\",\"token_type\":\"Bearer\",\"expires_in\":3600}");
  }

  private static void approval(HttpExchange ex) throws IOException {
    String path = ex.getRequestURI().getPath();
    if ("POST".equals(ex.getRequestMethod()) && "/api/approvals".equals(path)) {
      String key = ex.getRequestHeaders().getFirst("Idempotency-Key");
      if (key == null || key.isBlank()) { send(ex, 400, error("idempotency_key_required")); return; }
      String raw; try { raw = read(ex); } catch (IOException e) { send(ex, 413, error("request_too_large")); return; }
      String hash = sha256(raw);
      Approval a;
      synchronized (approvalLock) {
        IdempotentApproval existing = idempotency.get(key);
        if (existing != null) {
          if (!MessageDigest.isEqual(existing.bodyHash().getBytes(StandardCharsets.UTF_8), hash.getBytes(StandardCharsets.UTF_8))) {
            send(ex, 409, error("idempotency_conflict")); return;
          }
          send(ex, 200, approvalJson(approvals.get(existing.approvalId()))); return;
        }
        Map<String, String> body = jsonFields(raw);
        a = new Approval("apr_" + UUID.randomUUID(), "pending",
            body.getOrDefault("requested_by", "unknown"), body.getOrDefault("resource", ""));
        approvals.put(a.id(), a);
        idempotency.put(key, new IdempotentApproval(hash, a.id()));
      }
      send(ex, 201, approvalJson(a));
      return;
    }
    if ("GET".equals(ex.getRequestMethod()) && path.startsWith("/api/approvals/")) {
      Approval a = approvals.get(path.substring("/api/approvals/".length()));
      if (a == null) { send(ex, 404, error("not_found")); return; }
      send(ex, 200, approvalJson(a));
      return;
    }
    if ("POST".equals(ex.getRequestMethod()) && path.startsWith("/api/approvals/") && path.endsWith("/approve")) {
      String id = path.substring("/api/approvals/".length(), path.length() - "/approve".length());
      synchronized (approvalLock) {
        Approval old = approvals.get(id);
        if (old == null) { send(ex, 404, error("not_found")); return; }
        if (!"pending".equals(old.status())) { send(ex, 409, error("approval_state_conflict")); return; }
        Approval next = new Approval(old.id(), "approved", old.requestedBy(), old.resource());
        approvals.put(id, next);
        send(ex, 200, approvalJson(next));
      }
      return;
    }
    send(ex, 404, error("not_found"));
  }

  private static void webhook(HttpExchange ex) throws IOException {
    if (!"POST".equals(ex.getRequestMethod())) { send(ex, 405, error("method_not_allowed")); return; }
    String eventId = ex.getRequestHeaders().getFirst("X-Event-Id");
    if (eventId == null || eventId.isBlank()) { send(ex, 400, error("event_id_required")); return; }
    String timestamp = ex.getRequestHeaders().getFirst("X-Webhook-Timestamp");
    String signature = ex.getRequestHeaders().getFirst("X-Webhook-Signature");
    String payload; try { payload = read(ex); } catch (IOException e) { send(ex, 413, error("request_too_large")); return; }
    if (!validWebhookSignature(timestamp, signature, payload)) { send(ex, 401, error("invalid_webhook_signature")); return; }
    String previous = webhookEvents.putIfAbsent(eventId, payload);
    if (previous != null && !previous.equals(payload)) { send(ex, 409, error("event_id_conflict")); return; }
    boolean duplicate = previous != null;
    ex.getResponseHeaders().set("X-Webhook-Id", eventId);
    ex.getResponseHeaders().set("X-Webhook-Signature", "sha256=" + signWebhook(timestamp, payload));
    send(ex, 202, "{\"accepted\":true,\"duplicate\":" + duplicate + "}");
  }

  private static boolean validWebhookSignature(String timestamp, String signature, String payload) {
    if (timestamp == null || signature == null || !signature.startsWith("sha256=")) return false;
    try {
      long seconds = Long.parseLong(timestamp);
      if (Math.abs(System.currentTimeMillis() / 1000 - seconds) > WEBHOOK_MAX_SKEW_SECONDS) return false;
      return MessageDigest.isEqual(signWebhook(timestamp, payload).getBytes(StandardCharsets.UTF_8), signature.substring(7).getBytes(StandardCharsets.UTF_8));
    } catch (RuntimeException e) { return false; }
  }

  private static String signWebhook(String timestamp, String payload) {
    try {
      Mac mac = Mac.getInstance("HmacSHA256");
      mac.init(new SecretKeySpec(WEBHOOK_SECRET.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
      return hex(mac.doFinal((timestamp + "." + payload).getBytes(StandardCharsets.UTF_8)));
    } catch (Exception e) { throw new IllegalStateException(e); }
  }

  private static boolean validVerifier(String challenge, String verifier) {
    return challenge.isBlank() || (!verifier.isBlank() && challenge.equals(base64UrlSha256(verifier)));
  }
  private static String approvalJson(Approval a) { return "{\"id\":\"" + json(a.id()) + "\",\"status\":\"" + json(a.status()) + "\",\"requested_by\":\"" + json(a.requestedBy()) + "\",\"resource\":\"" + json(a.resource()) + "\"}"; }
  private static String error(String code) { return "{\"error\":{\"code\":\"" + json(code) + "\"}}"; }
  private static String read(HttpExchange ex) throws IOException { long length = ex.getRequestHeaders().getFirst("Content-Length") == null ? -1 : Long.parseLong(ex.getRequestHeaders().getFirst("Content-Length")); if (length > 64 * 1024) throw new IOException("request body too large"); byte[] data = ex.getRequestBody().readNBytes(64 * 1024 + 1); if (data.length > 64 * 1024) throw new IOException("request body too large"); return new String(data, StandardCharsets.UTF_8); }
  private static void send(HttpExchange ex, int status, String body) throws IOException { byte[] bytes = body.getBytes(StandardCharsets.UTF_8); ex.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8"); ex.sendResponseHeaders(status, bytes.length); ex.getResponseBody().write(bytes); ex.close(); }
  private static Map<String, String> query(URI uri) { return form(uri.getRawQuery()); }
  private static Map<String, String> form(String input) { Map<String, String> out = new ConcurrentHashMap<>(); if (input == null || input.isBlank()) return out; for (String p : input.split("&")) { String[] kv = p.split("=", 2); if (kv.length == 2) out.put(URLDecoder.decode(kv[0], StandardCharsets.UTF_8), URLDecoder.decode(kv[1], StandardCharsets.UTF_8)); } return out; }
  private static Map<String, String> jsonFields(String input) { Map<String, String> out = new ConcurrentHashMap<>(); java.util.regex.Matcher matcher = java.util.regex.Pattern.compile("\\\"([^\\\"]+)\\\"\\s*:\\s*\\\"((?:\\\\.|[^\\\"])*)\\\"").matcher(input); while (matcher.find()) out.put(matcher.group(1), unescapeJson(matcher.group(2))); return out; }
  private static String encode(String value) { return URLEncoder.encode(value, StandardCharsets.UTF_8); }
  private static String json(String value) { StringBuilder out = new StringBuilder(); for (int i = 0; i < value.length(); i++) { char c = value.charAt(i); switch (c) { case '\\' -> out.append("\\\\"); case '"' -> out.append("\\\""); case '\n' -> out.append("\\n"); case '\r' -> out.append("\\r"); case '\t' -> out.append("\\t"); default -> { if (Character.isISOControl(c)) out.append("\\u%04x".formatted((int) c)); else out.append(c); } } } return out.toString(); }
  private static String unescapeJson(String value) { return value.replace("\\\"", "\"").replace("\\\\", "\\").replace("\\n", "\n").replace("\\r", "\r").replace("\\t", "\t"); }
  private static String base64UrlSha256(String value) { return Base64.getUrlEncoder().withoutPadding().encodeToString(digest(value)); }
  private static String sha256(String value) { return hex(digest(value)); }
  private static String hex(byte[] bytes) { StringBuilder out = new StringBuilder(); for (byte b : bytes) out.append("%02x".formatted(b & 0xff)); return out.toString(); }
  private static byte[] digest(String value) { try { return MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)); } catch (Exception e) { throw new IllegalStateException(e); } }
}
