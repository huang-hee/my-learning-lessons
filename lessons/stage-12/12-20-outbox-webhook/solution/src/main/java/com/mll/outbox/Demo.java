package com.mll.outbox;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.sql.SQLException;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

public final class Demo {
  private static final long START = 1_800_000_000L;
  private static final int MAX_BODY = 64 * 1024;
  private static final String TIMESTAMP = "X-Webhook-Timestamp";
  private static final String SIGNATURE = "X-Webhook-Signature";

  public static void main(String[] args) throws Exception {
    Path enterpriseFile = Files.createTempFile("mll-enterprise-", ".sqlite");
    Path receiverFile = Files.createTempFile("mll-local-", ".sqlite");
    try {
      run(enterpriseFile, receiverFile);
    } finally {
      Files.deleteIfExists(enterpriseFile);
      Files.deleteIfExists(receiverFile);
    }
  }

  private static void run(Path enterpriseFile, Path receiverFile) throws Exception {
    byte[] sharedSecret = new byte[32];
    new SecureRandom().nextBytes(sharedSecret);
    var signer = new Webhook(sharedSecret);
    var receiver = new Receiver(receiverFile, new Webhook(sharedSecret));
    var enterprise = new Enterprise(enterpriseFile);
    var clock = new AtomicLong(START);
    var loseFirstResponse = new AtomicBoolean(true);
    var offline = new AtomicBoolean(false);
    HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext("/webhooks/events", exchange -> {
      try (exchange) {
        int status = offline.get() ? 503 : receive(exchange, receiver, clock.get());
        if (status == 202 && loseFirstResponse.getAndSet(false)) status = 503;
        exchange.sendResponseHeaders(status, -1);
      }
    });
    server.start();
    try (HttpClient client = HttpClient.newHttpClient()) {
      URI url = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/webhooks/events");
      Enterprise.Sender sender = (body, now) -> post(client, url, signer, body, now);
      show(enterprise, receiver, sender, clock, offline);
    } finally {
      server.stop(0);
    }
  }

  private static void show(Enterprise enterprise, Receiver receiver, Enterprise.Sender sender,
      AtomicLong clock, AtomicBoolean offline) throws Exception {
    Event event = new Event("evt-1001", "WO-1001", "INC-123", "APPROVED");
    System.out.println("第 1 幕　企业审批与待投递事件一并提交");
    enterprise.approve(event, START);
    System.out.printf("%s → %s，企业决定=%s，outbox=%s%n", event.ticketId(),
        event.externalId(), enterprise.decision(event.externalId()), status(enterprise, event));

    System.out.println("第 2 幕　观察同一事件的两次投递");
    tick(enterprise, sender, clock, 0);
    System.out.printf("首次投递后本地写入=%d，outbox=%s%n",
        receiver.appliedCount(event.ticketId()), status(enterprise, event));
    tick(enterprise, sender, clock, 5);
    System.out.printf("再次投递后本地写入=%d，outbox=%s%n",
        receiver.appliedCount(event.ticketId()), status(enterprise, event));

    System.out.println("第 3 幕　本地持续不可用");
    offline.set(true);
    Event unavailable = new Event("evt-1002", "WO-1002", "INC-124", "APPROVED");
    enterprise.approve(unavailable, START + 20);
    tick(enterprise, sender, clock, 20);
    tick(enterprise, sender, clock, 25);
    tick(enterprise, sender, clock, 35);
    var outcome = enterprise.delivery(unavailable.eventId());
    System.out.printf("outbox=%s，尝试=%d，最后错误=%s%n", status(enterprise, unavailable),
        outcome == null ? 0 : outcome.attempts(), outcome == null ? null : outcome.lastError());
  }

  private static void tick(Enterprise enterprise, Enterprise.Sender sender, AtomicLong clock,
      long elapsed) throws SQLException, InterruptedException {
    clock.set(START + elapsed);
    enterprise.deliverNext(clock.get(), sender);
  }

  private static String status(Enterprise enterprise, Event event) throws SQLException {
    var delivery = enterprise.delivery(event.eventId());
    return delivery == null ? "无记录" : delivery.status();
  }

  // #region 发送原始字节
  private static int post(HttpClient client, URI url, Webhook signer, byte[] body, long now)
      throws IOException, InterruptedException {
    String timestamp = Long.toString(now);
    var request = HttpRequest.newBuilder(url)
        .timeout(Duration.ofSeconds(2))
        .header("Content-Type", "application/json")
        .header(TIMESTAMP, timestamp)
        .header(SIGNATURE, signer.sign(timestamp, body))
        .POST(HttpRequest.BodyPublishers.ofByteArray(body))
        .build();
    return client.send(request, HttpResponse.BodyHandlers.discarding()).statusCode();
  }
  // #endregion 发送原始字节

  // #region 读取原始字节
  private static int receive(HttpExchange exchange, Receiver receiver, long now)
      throws IOException {
    if (!"POST".equals(exchange.getRequestMethod())) return 405;
    byte[] body = exchange.getRequestBody().readNBytes(MAX_BODY + 1);
    if (body.length > MAX_BODY) return 413;

    var headers = exchange.getRequestHeaders();
    try {
      return receiver.receive(headers.getFirst(TIMESTAMP), headers.getFirst(SIGNATURE), body, now);
    } catch (SQLException error) {
      return 500;
    }
  }
  // #endregion 读取原始字节
}
