package com.mll.bridge;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.interfaces.RSAPublicKey;
import java.time.Instant;
import java.util.Base64;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Collectors;

/**
 * 本地假的公司身份提供方，由 9.16 的那个改来，多了三条规矩：授权请求必须带 S256 的 PKCE，
 * 回调地址必须是登记过的，换令牌要出示客户端密钥。不问密码，点谁就是谁。
 * 签名用的密钥对每次启动现生成，只在内存里。tamper 用来签发有问题的 ID Token。
 */
public final class JudgeIdp implements AutoCloseable {
    /** 下一个 ID Token 哪里不对。 */
    public enum Tamper { NONE, SIGNATURE, ISSUER, AUDIENCE, EXPIRED, NONCE }

    private static final Map<String, List<String>> USERS = Map.of(
            "ada", List.of("USER"), "dan", List.of("USER"),
            "bob", List.of("USER", "APPROVER"), "carol", List.of("USER", "APPROVER"));
    /** 登记的客户端。回调地址的端口不限，本机的应用常常换端口。 */
    private static final String CLIENT = "workbench";
    private static final String CALLBACK = "http://127\\.0\\.0\\.1:\\d+/login/oauth2/code/company";

    private record Key(String id, KeyPair pair) {}

    /** 授权码背后记着的东西，用一次就删。 */
    private record Grant(String user, Map<String, String> request) {}

    static {
        // JDK 自带的 HttpServer 分两次写响应头和响应体，Linux 上第二次要等对方确认第一次，带内容的回答都慢约 40 毫秒；
        // 打开 nodelay 就不等。JDK 只在第一次用到 HttpServer 时读这个设置，所以要写在建服务之前
        System.setProperty("sun.net.httpserver.nodelay", "true");
    }

    private final HttpServer server;
    private final String clientSecret;
    private final List<Key> keys = new CopyOnWriteArrayList<>();
    private final Map<String, Grant> codes = new ConcurrentHashMap<>();

    public volatile Tamper tamper = Tamper.NONE;
    /** 最近一次授权请求和令牌请求带的参数。 */
    public volatile Map<String, String> lastAuthorize = Map.of();
    public volatile Map<String, String> lastToken = Map.of();
    public final AtomicInteger tokenRequests = new AtomicInteger();

    private JudgeIdp(int port, String clientSecret) throws IOException {
        this.clientSecret = clientSecret;
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), port), 0);
        server.createContext("/authorize", exchange -> handle(exchange, this::authorize));
        server.createContext("/token", exchange -> handle(exchange, this::token));
        server.createContext("/jwks", exchange -> handle(exchange, this::jwks));
        server.createContext("/.well-known/openid-configuration", exchange -> handle(exchange, this::metadata));
        rotateKey();
        server.start();
    }

    /** port 写 0 时用一个空闲的端口。 */
    public static JudgeIdp start(int port, String clientSecret) throws IOException {
        return new JudgeIdp(port, clientSecret);
    }

    public String issuer() {
        return "http://127.0.0.1:" + server.getAddress().getPort();
    }

    @Override
    public void close() {
        server.stop(0);
    }

    /** 授权端点：浏览器来到这里。选好用户以后，带着一次性的授权码跳回去。 */
    private Reply authorize(HttpExchange exchange) {
        String query = exchange.getRequestURI().getRawQuery();
        Map<String, String> request = decode(query);
        String redirect = request.getOrDefault("redirect_uri", "");
        // 客户端和回调地址不对时不能跳回去，那个地址可能是别人的
        if (!CLIENT.equals(request.get("client_id"))
                || !redirect.matches(CALLBACK)) {
            return Reply.error("invalid_request");
        }
        String challenge = request.getOrDefault("code_challenge", "");
        boolean pkce = "S256".equals(request.get("code_challenge_method"))
                && challenge.matches("[A-Za-z0-9_-]{43}");
        if (!pkce) {
            return Reply.redirect(redirect + "?error=invalid_request&state="
                    + encode(request.getOrDefault("state", "")));
        }
        String user = request.get("user");
        if (user == null) return Reply.html(chooseUser(query));
        if (!USERS.containsKey(user)) return Reply.error("access_denied");
        lastAuthorize = request;
        String code = random();
        codes.put(code, new Grant(user, request));
        return Reply.redirect(redirect
                + "?code=" + code + "&state=" + encode(request.getOrDefault("state", "")));
    }

    /** 令牌端点：本站的服务端来到这里，用授权码换令牌。 */
    private Reply token(HttpExchange exchange) throws Exception {
        tokenRequests.incrementAndGet();
        String expected = "Basic " + Base64.getEncoder().encodeToString(
                (CLIENT + ":" + clientSecret).getBytes(StandardCharsets.UTF_8));
        if (!expected.equals(exchange.getRequestHeaders().getFirst("Authorization"))) {
            return Reply.error("invalid_client");
        }
        byte[] body = exchange.getRequestBody().readAllBytes();
        var form = decode(new String(body, StandardCharsets.UTF_8));
        lastToken = form;
        Grant grant = codes.remove(form.getOrDefault("code", ""));
        if (grant == null) return Reply.error("invalid_grant");
        Map<String, String> request = grant.request();
        if (!request.get("redirect_uri").equals(form.get("redirect_uri"))) {
            return Reply.error("invalid_grant");
        }
        String verifier = form.getOrDefault("code_verifier", "");
        if (!request.get("code_challenge").equals(sha256(verifier))) {
            return Reply.error("invalid_grant");
        }
        String idToken = idToken(
                grant.user(), request.get("client_id"), request.get("nonce"));
        return Reply.json(json(Map.of(
                "access_token", accessToken(grant.user(), Tamper.NONE),
                "id_token", idToken,
                "token_type", "Bearer",
                "expires_in", 600)));
    }

    /** ID Token：告诉本站登录的是谁，aud 是本站的 client_id。 */
    private String idToken(String user, String clientId, String nonce) throws GeneralSecurityException {
        Map<String, Object> claims = claims(user, clientId, tamper);
        if (nonce != null) claims.put("nonce", tamper == Tamper.NONCE ? "another-login" : nonce);
        return sign(claims, tamper);
    }

    /** 访问令牌：调用接口用，aud 是接口的名字。 */
    public String accessToken(String user, Tamper tamper) throws GeneralSecurityException {
        return sign(claims(user, "workbench-api", tamper), tamper);
    }

    private Map<String, Object> claims(String user, String audience, Tamper tamper) {
        long now = Instant.now().getEpochSecond();
        boolean expired = tamper == Tamper.EXPIRED;
        Map<String, Object> claims = new LinkedHashMap<>();
        claims.put("iss", tamper == Tamper.ISSUER ? "http://127.0.0.1:9/other-company" : issuer());
        claims.put("sub", user);
        claims.put("aud", List.of(tamper == Tamper.AUDIENCE ? "another-app" : audience));
        claims.put("iat", expired ? now - 3600 : now);
        claims.put("exp", expired ? now - 600 : now + 600);
        claims.put("roles", USERS.get(user));
        return claims;
    }

    private String sign(Map<String, Object> claims, Tamper tamper) throws GeneralSecurityException {
        Key key = keys.getLast();
        String head = "{\"alg\":\"RS256\",\"typ\":\"JWT\",\"kid\":\"" + key.id() + "\"}";
        String content = base64(head.getBytes(StandardCharsets.UTF_8))
                + "." + base64(json(claims).getBytes(StandardCharsets.UTF_8));
        // 伪造签名：kid 照写，私钥却是另一把
        KeyPair pair = tamper == Tamper.SIGNATURE ? newKeyPair() : key.pair();
        Signature signer = Signature.getInstance("SHA256withRSA");
        signer.initSign(pair.getPrivate());
        signer.update(content.getBytes(StandardCharsets.US_ASCII));
        return content + "." + base64(signer.sign());
    }

    /** 换一把新的签名密钥，旧的公钥留着，之前签发的令牌还能验证。 */
    public void rotateKey() {
        keys.add(new Key("key-" + (keys.size() + 1), newKeyPair()));
    }

    /** 公钥端点：只公布公钥，谁都能来取。 */
    private Reply jwks(HttpExchange exchange) {
        List<Map<String, Object>> published = keys.stream().map(JudgeIdp::publicKey).toList();
        return Reply.json(json(Map.of("keys", published)));
    }

    private static Map<String, Object> publicKey(Key key) {
        RSAPublicKey rsa = (RSAPublicKey) key.pair().getPublic();
        return Map.of("kty", "RSA", "use", "sig", "alg", "RS256", "kid", key.id(),
                "n", base64(unsigned(rsa.getModulus().toByteArray())),
                "e", base64(unsigned(rsa.getPublicExponent().toByteArray())));
    }

    private Reply metadata(HttpExchange exchange) {
        return Reply.json(json(Map.of(
                "issuer", issuer(),
                "authorization_endpoint", issuer() + "/authorize",
                "token_endpoint", issuer() + "/token",
                "jwks_uri", issuer() + "/jwks",
                "response_types_supported", List.of("code"),
                "subject_types_supported", List.of("public"),
                "id_token_signing_alg_values_supported", List.of("RS256"))));
    }

    private static String chooseUser(String query) {
        String links = USERS.keySet().stream().sorted()
                .map(user -> "<p><a href=\"/authorize?" + query.replace("&", "&amp;") + "&amp;user=" + user
                        + "\">以 " + user + " 的身份登录</a></p>")
                .collect(Collectors.joining());
        return "<!doctype html><meta charset=\"utf-8\"><title>假的公司登录页</title><h1>假的公司登录页</h1>" + links;
    }

    private static KeyPair newKeyPair() {
        try {
            KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
            generator.initialize(2048);
            return generator.generateKeyPair();
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    private static byte[] unsigned(byte[] bytes) {
        return bytes[0] == 0 ? java.util.Arrays.copyOfRange(bytes, 1, bytes.length) : bytes;
    }

    private static String random() {
        byte[] bytes = new byte[24];
        new SecureRandom().nextBytes(bytes);
        return base64(bytes);
    }

    private static String sha256(String text) throws GeneralSecurityException {
        return base64(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.US_ASCII)));
    }

    private static String base64(byte[] bytes) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static String encode(String text) {
        return URLEncoder.encode(text, StandardCharsets.UTF_8);
    }

    private static Map<String, String> decode(String query) {
        Map<String, String> values = new LinkedHashMap<>();
        if (query == null) return values;
        for (String pair : query.split("&")) {
            String[] parts = pair.split("=", 2);
            if (parts.length == 2) values.put(parts[0], URLDecoder.decode(parts[1], StandardCharsets.UTF_8));
        }
        return values;
    }

    /** 只够写出上面这几种数据的 JSON。 */
    private static String json(Object value) {
        if (value instanceof Map<?, ?> map) {
            return map.entrySet().stream()
                    .map(entry -> json(entry.getKey()) + ":" + json(entry.getValue()))
                    .collect(Collectors.joining(",", "{", "}"));
        }
        if (value instanceof Collection<?> items) {
            return items.stream().map(JudgeIdp::json).collect(Collectors.joining(",", "[", "]"));
        }
        if (value instanceof Number) return value.toString();
        return "\"" + value.toString().replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
    }

    private record Reply(int status, String type, String location, String body) {
        static Reply json(String body) {
            return new Reply(200, "application/json", null, body);
        }

        static Reply html(String body) {
            return new Reply(200, "text/html; charset=utf-8", null, body);
        }

        static Reply redirect(String location) {
            return new Reply(302, "text/plain", location, "");
        }

        static Reply error(String code) {
            return new Reply(400, "application/json", null, "{\"error\":\"" + code + "\"}");
        }
    }

    private interface Handler {
        Reply handle(HttpExchange exchange) throws Exception;
    }

    private static void handle(HttpExchange exchange, Handler handler) throws IOException {
        Reply reply;
        try {
            reply = handler.handle(exchange);
        } catch (Exception e) {
            reply = Reply.error("server_error");
        }
        try (exchange) {
            byte[] body = reply.body().getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", reply.type());
            if (reply.location() != null) exchange.getResponseHeaders().set("Location", reply.location());
            exchange.sendResponseHeaders(reply.status(), body.length == 0 ? -1 : body.length);
            if (body.length > 0) exchange.getResponseBody().write(body);
        }
    }

    /** 单独运行：java JudgeIdp.java 端口。客户端密钥从环境变量来，标准输入关闭时退出。 */
    public static void main(String[] args) throws IOException {
        int port = args.length == 0 ? 0 : Integer.parseInt(args[0]);
        try (JudgeIdp idp = start(port, System.getenv("IDP_CLIENT_SECRET"))) {
            System.out.println(idp.issuer());
            while (System.in.read() != -1) {
                // 等启动它的脚本关掉管道
            }
        }
    }
}
