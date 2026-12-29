import com.sun.net.httpserver.HttpsConfigurator;
import com.sun.net.httpserver.HttpsServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.util.Iterator;
import java.util.List;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManagerFactory;

/** 连接检查过的那个 IP，证书仍然按域名核对。运行：java examples/PinnedAddress.java */
public class PinnedAddress {
    // #region pinned
    /** 直接连 address，不再解析 host。host 只用来核对证书和写请求头。 */
    static String post(SSLContext tls, InetAddress address, int port, String host, String body) throws IOException {
        try (var plain = new Socket()) {
            plain.connect(new InetSocketAddress(address, port), 3000);
            plain.setSoTimeout(3000);
            try (var socket = (SSLSocket) tls.getSocketFactory().createSocket(plain, host, port, true)) {
                var options = socket.getSSLParameters();
                // SSLSocket 默认不核对域名，要自己打开
                options.setEndpointIdentificationAlgorithm("HTTPS");
                socket.setSSLParameters(options);
                socket.startHandshake();
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                socket.getOutputStream().write(("POST /events HTTP/1.1\r\nHost: " + host + "\r\nContent-Length: "
                        + bytes.length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                socket.getOutputStream().write(bytes);
                String answer = new String(socket.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
                return answer.lines().findFirst().orElse("没有回答");
            }
        }
    }
    // #endregion pinned

    public static void main(String[] args) throws Exception {
        // #region rebind
        // 攻击者的域名：第一次问答公网地址，第二次问答内网地址
        Iterator<String> dns = List.of("93.184.215.14", "10.0.0.8").iterator();
        System.out.println("检查时解析到 " + dns.next() + "，通过");
        System.out.println("连接时又解析一次，连到了 " + dns.next());
        // #endregion rebind

        Path directory = Files.createTempDirectory("mll-tls-");
        Path file = directory.resolve("demo.p12");
        try {
            KeyStore certificate = selfSigned(file);
            HttpsServer server = HttpsServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            SSLContext tls = context(certificate);
            server.setHttpsConfigurator(new HttpsConfigurator(tls));
            server.createContext("/events", exchange -> {
                exchange.getRequestBody().readAllBytes();
                exchange.sendResponseHeaders(202, -1);
                exchange.close();
            });
            server.start();
            try {
                int port = server.getAddress().getPort();
                InetAddress checked = InetAddress.getByName("127.0.0.1");
                System.out.println("连检查过的 IP，域名是 hooks.example.com：" + post(tls, checked, port, "hooks.example.com", "{}"));
                try {
                    post(tls, checked, port, "other.example.com", "{}");
                } catch (SSLException mismatch) {
                    System.out.println("连检查过的 IP，域名是 other.example.com：证书对不上，不发送");
                }
            } finally {
                server.stop(0);
            }
        } finally {
            Files.deleteIfExists(file);
            Files.deleteIfExists(directory);
        }
    }

    /** 用 JDK 自带的 keytool 现做一张只给 hooks.example.com 用的证书。 */
    static KeyStore selfSigned(Path file) throws Exception {
        String keytool = Path.of(System.getProperty("java.home"), "bin", "keytool").toString();
        int code = new ProcessBuilder(keytool, "-genkeypair", "-alias", "demo", "-keyalg", "EC", "-storetype", "PKCS12",
                "-keystore", file.toString(), "-storepass", "changeit", "-dname", "CN=hooks.example.com",
                "-ext", "san=dns:hooks.example.com").redirectErrorStream(true)
                .redirectOutput(ProcessBuilder.Redirect.DISCARD).start().waitFor();
        if (code != 0) throw new IOException("keytool 没有做出证书");
        return KeyStore.getInstance(file.toFile(), "changeit".toCharArray());
    }

    static SSLContext context(KeyStore store) throws Exception {
        var keys = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
        keys.init(store, "changeit".toCharArray());
        // 只信任这一张证书，正式环境用系统自带的信任列表
        var trust = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        trust.init(store);
        SSLContext context = SSLContext.getInstance("TLS");
        context.init(keys.getKeyManagers(), trust.getTrustManagers(), null);
        return context;
    }
}
