package com.mll.outbox;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.extension.ExtensionContext;
import org.junit.jupiter.api.extension.TestExecutionExceptionHandler;
import org.junit.jupiter.api.io.TempDir;

@ExtendWith(OutboxGradeTest.UnexpectedFailure.class)
final class OutboxGradeTest {
  private static final long NOW = 1_800_000_000;
  private static final byte[] DEMO_KEY = HexFormat.of()
      .parseHex("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f");

  @TempDir Path directory;
  private Enterprise enterprise;
  private Receiver receiver;
  private final Webhook webhook = new Webhook(DEMO_KEY);
  private final Event event = new Event("evt-grade-7", "WO-9020", "INC-907", "APPROVED");

  @BeforeEach
  void createDatabases() throws SQLException {
    enterprise = new Enterprise(directory.resolve("enterprise.sqlite"));
    receiver = new Receiver(directory.resolve("local.sqlite"), webhook);
  }

  @Test
  @DisplayName("提交审批时同时保存业务结果和待投递事件")
  void commitBoth() throws Exception {
    enterprise.approve(event, NOW);
    verify("APPROVED", enterprise.decision(event.externalId()), "提交后找不到原审批决定");
    var expected = new Enterprise.Delivery(event.eventId(), "pending", 0, NOW, null);
    verify(expected, enterprise.delivery(event.eventId()), "提交后找不到对应的初始待投递记录");
  }

  @Test
  @DisplayName("outbox 写入失败时回滚同一次审批")
  void rollBackApproval() throws Exception {
    enterprise.approve(event, NOW);
    var differentOrder = new Event(event.eventId(), "WO-COLLISION", "INC-OTHER", "APPROVED");
    assertThrows(SQLException.class, () -> enterprise.approve(differentOrder, NOW),
        "发生：复用了已有事件号\n期望：报告 outbox 主键冲突\n实际：写入没有报告数据库冲突");
    verify(null, enterprise.decision(differentOrder.externalId()), "发生冲突后留下了新的实体");
    verify("APPROVED", enterprise.decision(event.externalId()), "回滚改动了先前已提交的审批");
  }

  @Test
  @DisplayName("独立投递器只发送到期事件并在收到 2xx 后记为已发送")
  void sendAfterCommit() throws Exception {
    enterprise.approve(event, NOW);
    // 从同一数据库重新打开，排除投递依赖原服务实例内存的情况。
    var worker = new Enterprise(directory.resolve("enterprise.sqlite"));
    List<Event> delivered = new ArrayList<>();
    Enterprise.Sender sender = (body, now) -> {
      delivered.add(Event.fromBody(body));
      return 204;
    };
    verify(false, worker.deliverNext(NOW - 1, sender), "尚未到期就开始发送");
    verify(List.of(), delivered, "尚未到期已调用外部接收端");
    verify(true, worker.deliverNext(NOW, sender), "已到期记录没有被发送");
    verify(List.of(event), delivered, "发出的正文和 outbox 对应的审批不一致");
    verify("sent", worker.delivery(event.eventId()).status(), "收到 204 仍未记为已发送");
    verify(false, worker.deliverNext(NOW + 100, sender), "已发送的记录被再次投递");
  }

  @Test
  @DisplayName("用共享密钥为时间戳和原始请求体生成 HMAC 签名")
  void signOriginalBytes() {
    String timestamp = Long.toString(NOW);
    byte[] body = "{\"decision\": \"批准\"}\n".getBytes(StandardCharsets.UTF_8);
    var expected = "sha256=cfb2c064afbf1dd245db5dec1c24e09169fbce1ca4c19f14571040d74af7bcc4";
    verify(expected, webhook.sign(timestamp, body), "签名与同一密钥及原始字节的对照结果不一致");
  }

  @Test
  @DisplayName("验签拒绝篡改、错误密钥和过期请求")
  void rejectUnauthenticated() throws Exception {
    byte[] body = event.toBody();
    String timestamp = Long.toString(NOW);
    String signature = webhook.sign(timestamp, body);
    verify(true, webhook.verify(timestamp, signature, body, NOW + 300), "有效签名被拒绝");
    verify(true, webhook.verify(timestamp,
        "sha256=" + signature.substring(7).toUpperCase(Locale.ROOT), body, NOW),
        "合法的大写十六进制摘要被拒绝");
    verify(401, receiver.receive(timestamp, signature,
        new Event(event.eventId(), "WO-FAKE", event.externalId(), "APPROVED").toBody(), NOW),
        "正文改动后仍被接收");
    byte[] otherKey = DEMO_KEY.clone();
    otherKey[0] = 8;
    verify(401, receiver.receive(timestamp, new Webhook(otherKey).sign(timestamp, body), body, NOW),
        "使用另一份密钥产生的签名通过");
    verify(401, receiver.receive(timestamp, signature, body, NOW + 301), "已超出旧请求时间窗");
    verify(401, receiver.receive(timestamp, signature, body, NOW - 301), "已超出未来偏差时间窗");
    verify(401, receiver.receive(Long.toString(Long.MIN_VALUE), signature, body, NOW),
        "越界时间没有被安全拒绝");
    verify(401, receiver.receive(timestamp, "sha256=" + "x".repeat(64), body, NOW),
        "格式错误的签名没有被拒绝");
    verify(0, receiver.appliedCount(event.ticketId()), "拒绝请求仍留下了本地结果");
  }

  @Test
  @DisplayName("有效事件原样重投只写一次，同号异文返回冲突")
  void applyOnlyOnce() throws Exception {
    byte[] body = event.toBody();
    String timestamp = Long.toString(NOW);
    String signature = webhook.sign(timestamp, body);
    Path receiverFile = directory.resolve("local.sqlite");
    try (var db = DriverManager.getConnection("jdbc:sqlite:" + receiverFile);
        var sql = db.createStatement()) {
      sql.executeUpdate("""
          CREATE TRIGGER force_failure BEFORE INSERT ON local_results
          BEGIN SELECT RAISE(ABORT, 'forced write failure'); END
          """);
      assertThrows(SQLException.class, () -> receiver.receive(timestamp, signature, body, NOW),
          "发生：本地业务表写入失败\n期望：报告数据库失败，留待重投\n实际：接收返回了正常结果");
      sql.executeUpdate("DROP TRIGGER force_failure");
    }
    verify(202, receiver.receive(timestamp, signature, body, NOW),
        "业务表写入失败后残留了去重记录，重投没能首次写入");

    var restarted = new Receiver(receiverFile, webhook);
    String later = Long.toString(NOW + 5);
    verify(200, restarted.receive(later, webhook.sign(later, body), body, NOW + 5),
        "进程重启后，相同事件重投未确认成功");
    verify(1, restarted.appliedCount(event.ticketId()), "重投又写入一次本地审批");

    byte[] changed = new Event(event.eventId(), "WO-CONFLICT", event.externalId(), "APPROVED").toBody();
    verify(409, restarted.receive(later, webhook.sign(later, changed), changed, NOW + 5),
        "相同事件号配不同正文应报告冲突");
    verify(0, restarted.appliedCount("WO-CONFLICT"), "冲突的正文产生了新的审批结果");
  }

  @Test
  @DisplayName("前两次失败按 5 秒和 10 秒退避，重试沿用原事件")
  void retrySameDelivery() throws Exception {
    enterprise.approve(event, NOW);
    List<Event> sent = new ArrayList<>();
    Enterprise.Sender unreliable = (body, now) -> {
      sent.add(Event.fromBody(body));
      if (sent.size() == 1) throw new IOException("模拟连接中断");
      return sent.size() == 2 ? 503 : 202;
    };

    verify(true, enterprise.deliverNext(NOW, unreliable), "没有执行第一次尝试");
    verify(new Enterprise.Delivery(event.eventId(), "pending", 1, NOW + 5, "网络请求失败"),
        enterprise.delivery(event.eventId()), "第一次失败的退避或错误原因不匹配");
    verify(false, enterprise.deliverNext(NOW + 4, unreliable), "未满 5 秒就发送了第二次");

    verify(true, enterprise.deliverNext(NOW + 5, unreliable), "到期后没有执行第二次尝试");
    verify(new Enterprise.Delivery(event.eventId(), "pending", 2, NOW + 15, "HTTP 503"),
        enterprise.delivery(event.eventId()), "第二次失败的退避没有从该次尝试重新计算");
    verify(false, enterprise.deliverNext(NOW + 14, unreliable), "未满第二次的 10 秒就再次发送");

    verify(true, enterprise.deliverNext(NOW + 15, unreliable), "到期后没有执行第三次尝试");
    verify(new Enterprise.Delivery(event.eventId(), "sent", 3, null, null),
        enterprise.delivery(event.eventId()), "第三次成功后仍残留重试状态");
    verify(List.of(event, event, event), sent, "投递间改变了事件号或业务内容");
  }

  @Test
  @DisplayName("第三次失败进入死信并停止自动投递")
  void stopAtDeadLetter() throws Exception {
    enterprise.approve(event, NOW);
    List<Long> sentAt = new ArrayList<>();
    Enterprise.Sender unavailable = (body, now) -> {
      sentAt.add(now);
      return 503;
    };
    enterprise.deliverNext(NOW, unavailable);
    enterprise.deliverNext(NOW + 5, unavailable);
    enterprise.deliverNext(NOW + 15, unavailable);
    var expected = new Enterprise.Delivery(event.eventId(), "dead_letter", 3, null, "HTTP 503");
    verify(expected, enterprise.delivery(event.eventId()), "第三次失败后没有进入死信");
    verify(false, enterprise.deliverNext(NOW + 999, unavailable), "死信仍被自动发送");
    verify(List.of(NOW, NOW + 5, NOW + 15), sentAt, "死信前后的实际发送次数或时间不符");
    verify("APPROVED", enterprise.decision(event.externalId()), "投递失败改动了已提交审批");
  }

  static final class UnexpectedFailure implements TestExecutionExceptionHandler {
    @Override
    public void handleTestExecutionException(ExtensionContext context, Throwable failure)
        throws Throwable {
      if (!(failure instanceof Exception)) throw failure;
      throw new AssertionError("发生：执行「" + context.getDisplayName() + "」时异常退出"
          + "\n期望：返回可供判题检查的结果"
          + "\n实际：抛出 " + failure.getClass().getSimpleName(), failure);
    }
  }

  private static void verify(Object expected, Object actual, String what) {
    assertEquals(expected, actual, () -> "发生：" + what + "\n期望：" + expected + "\n实际：" + actual);
  }
}
