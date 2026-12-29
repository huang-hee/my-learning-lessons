import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;

/** 用户填的地址，指到了只有服务器自己够得着的地方。运行：java examples/InnerTarget.java */
public class InnerTarget {
    // #region naive
    /** 看起来有检查：文字里有 127.0.0.1 或 localhost 就拒绝。 */
    static boolean looksSafe(String url) {
        return !url.contains("127.0.0.1") && !url.contains("localhost");
    }
    // #endregion naive

    static HttpServer serve(int status, String header, String value, String text) throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            byte[] body = text.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set(header, value);
            exchange.sendResponseHeaders(status, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
        return server;
    }

    // #region probe
    static void probe(String name, String url) throws Exception {
        if (!looksSafe(url)) {
            System.out.println(name + "拒绝");
            return;
        }
        try (var http = HttpClient.newBuilder().proxy(HttpClient.Builder.NO_PROXY)
                .followRedirects(HttpClient.Redirect.ALWAYS).build()) {
            var response = http.send(HttpRequest.newBuilder(URI.create(url)).build(),
                    HttpResponse.BodyHandlers.ofString());
            System.out.println(name + "读到了：" + response.body());
        }
    }
    // #endregion probe

    public static void main(String[] args) throws Exception {
        // 假装这是只对内网开放的管理接口
        HttpServer inner = serve(200, "Content-Type", "text/plain", "内网管理页：数据库地址 10.0.0.8");
        int port = inner.getAddress().getPort();
        // 假装这是攻击者自己的网站，把来的人都转到内网
        HttpServer outside = serve(302, "Location", "http://127.0.0.1:" + port + "/", "");
        try {
            // #region attacks
            probe("直接写回环地址　　　　", "http://127.0.0.1:" + port + "/");
            probe("换一种写法　　　　　　", "http://[::ffff:7f00:1]:" + port + "/");
            // 示例不联网，攻击者的网站也起在本机
            probe("自己的网站，再重定向　", "http://[::ffff:7f00:1]:" + outside.getAddress().getPort() + "/");
            // #endregion attacks
        } finally {
            inner.stop(0);
            outside.stop(0);
        }
    }
}
