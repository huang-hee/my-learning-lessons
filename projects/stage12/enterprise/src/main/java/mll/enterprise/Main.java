package mll.enterprise;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.util.concurrent.CountDownLatch;

public final class Main {
  private Main() {}

  static ObjectMapper json() {
    return new ObjectMapper()
        .enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION)
        .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
  }

  public static void main(String[] args) throws Exception {
    int port = Integer.parseInt(required("PORT"));
    Path database = Path.of(required("DB_PATH")).toAbsolutePath();
    Files.createDirectories(database.getParent());
    Path mockDatabase = database.resolveSibling(database.getFileName() + ".external.sqlite");
    String token = required("ENTERPRISE_INTERNAL_TOKEN");
    URI webhook = webhookUrl();
    String secret = required("ENTERPRISE_WEBHOOK_SECRET");
    var clock = Clock.systemUTC();
    var mapper = json();
    var stop = new CountDownLatch(1);
    var stopped = new CountDownLatch(1);
    try (var store = new EnterpriseStore(database, mapper);
         var simulated = new SimulatedEnterprise(mockDatabase);
         var dispatcher = new WebhookDispatcher(store, mapper, webhook, secret);
         var http = new EnterpriseHttp(port, token, store, simulated.client(), mapper, clock)) {
      Runtime.getRuntime().addShutdownHook(Thread.ofPlatform().unstarted(() -> {
        stop.countDown();
        try {
          stopped.await();
        } catch (InterruptedException error) {
          Thread.currentThread().interrupt();
        }
      }));
      dispatcher.start();
      http.start();
      System.out.println("企业连接器监听 127.0.0.1:" + http.port());
      stop.await();
    } finally {
      stopped.countDown();
    }
  }

  private static String required(String name) {
    String value = System.getenv(name);
    if (value == null || value.isBlank()) throw new IllegalArgumentException("必须设置 " + name);
    return value;
  }

  private static URI webhookUrl() {
    URI url = URI.create(required("ENTERPRISE_WEBHOOK_URL"));
    if (!("http".equals(url.getScheme()) || "https".equals(url.getScheme()))
        || url.getHost() == null || url.getRawUserInfo() != null || url.getRawFragment() != null) {
      throw new IllegalArgumentException("ENTERPRISE_WEBHOOK_URL 必须是 HTTP 或 HTTPS 地址");
    }
    return url;
  }
}
