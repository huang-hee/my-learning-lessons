import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.Map;

/** 本机起一个很小的授权服务器，再用客户端凭据向它换令牌。运行：java examples/FirstToken.java */
public class FirstToken {
    // #region server
    /** 登记过的应用：编号 → 密钥。真实的授权服务器只存密钥的哈希。 */
    static final Map<String, String> CLIENTS = Map.of("travel-app", "s3cret:with+symbols%");

    static void token(HttpExchange exchange) throws IOException {
        String authorization = exchange.getRequestHeaders().getFirst("Authorization");
        String form = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        System.out.println("  " + exchange.getRequestMethod() + " " + exchange.getRequestURI());
        System.out.println("  Authorization: " + authorization.substring(0, 12) + "…（已打码）");
        System.out.println("  Content-Type: " + exchange.getRequestHeaders().getFirst("Content-Type"));
        System.out.println("  " + form);

        if (CLIENTS.entrySet().stream().noneMatch(app -> basic(app.getKey(), app.getValue()).equals(authorization))) {
            reply(exchange, 401, "{\"error\":\"invalid_client\"}");
        } else if (!form.contains("grant_type=client_credentials")) {
            reply(exchange, 400, "{\"error\":\"unsupported_grant_type\"}");
        } else if (!form.contains("scope=" + encode("issues:write"))) {
            reply(exchange, 400, "{\"error\":\"invalid_scope\"}");
        } else {
            reply(exchange, 200, "{\"access_token\":\"demo-token-1\",\"token_type\":\"Bearer\","
                    + "\"expires_in\":300,\"scope\":\"issues:write\"}");
        }
    }
    // #endregion server

    static void reply(HttpExchange exchange, int status, String json) throws IOException {
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, bytes.length);
        exchange.getResponseBody().write(bytes);
        exchange.close();
    }

    // #region client
    static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }

    static String basic(String clientId, String clientSecret) {
        String pair = encode(clientId) + ":" + encode(clientSecret);
        return "Basic " + Base64.getEncoder().encodeToString(pair.getBytes(StandardCharsets.US_ASCII));
    }

    static void exchange(HttpClient http, URI endpoint, String secret, String scope) throws Exception {
        var request = HttpRequest.newBuilder(endpoint)
                .header("Authorization", basic("travel-app", secret))
                .header("Content-Type", "application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString(
                        "grant_type=client_credentials&scope=" + encode(scope)))
                .build();
        var response = http.send(request, HttpResponse.BodyHandlers.ofString());
        System.out.println("  → " + response.statusCode() + " " + response.body());
    }
    // #endregion client

    public static void main(String[] args) throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/oauth/token", FirstToken::token);
        server.start();
        URI endpoint = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/oauth/token");
        try (HttpClient http = HttpClient.newBuilder().proxy(HttpClient.Builder.NO_PROXY).build()) {
            System.out.println("凭据正确");
            exchange(http, endpoint, "s3cret:with+symbols%", "issues:write");
            System.out.println("密钥写错");
            exchange(http, endpoint, "wrong", "issues:write");
            System.out.println("要了没有登记的权限");
            exchange(http, endpoint, "s3cret:with+symbols%", "payroll:read");
        } finally {
            server.stop(0);
        }
    }
}
