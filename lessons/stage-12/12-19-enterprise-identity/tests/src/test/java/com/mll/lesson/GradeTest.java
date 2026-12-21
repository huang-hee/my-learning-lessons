package com.mll.lesson;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;

@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class GradeTest {
  private static final Scope OWNER = new Scope("travel", "lin", "shanghai");
  private static final Scope OTHER_TENANT = new Scope("other-travel", "lin", "shanghai");
  private static final Scope OTHER_SUBJECT = new Scope("travel", "wang", "shanghai");
  private static final Scope OTHER_WORKSPACE = new Scope("travel", "lin", "beijing");
  private static final Registration TRAVEL_ISSUES =
      new Registration("travel-issues", "ref/travel/incidents");
  private static final Command ISSUE = new Command("incidents", ResourceKind.ISSUE, "WO-1001",
      new Content("上海住宿超标复核", "每晚 680 元，超过上限 30 元，请补充说明。"));
  private static final Command CRM = new Command("incidents", ResourceKind.CRM_CONTACT,
      "WO-1001", new Content("运营部差旅联系人", "待复核"));
  private static final Command SECOND_CONNECTOR = new Command("desk", ResourceKind.ISSUE,
      "WO-1001", ISSUE.content());

  @Test
  @Order(1)
  @DisplayName("用当前租户的连接器凭据获取令牌再调用企业系统")
  void usesApplicationCredentials() {
    Fixture f = new Fixture(Set.of(grant(OWNER, ISSUE), grant(OTHER_TENANT, ISSUE)));
    SyncResult result = push(f, OWNER, ISSUE);
    check(Status.CREATED, result.status(), "有权限的工单没有成功推送");
    check(new TokenRequest(TRAVEL_ISSUES, "issues:write"), f.tokenRequest.get(),
        "发给取令牌接口的应用配置或权限不对");
    check(new RemoteRequest(f.accessToken, ResourceKind.ISSUE, ISSUE.content()), f.remoteRequest.get(),
        "企业系统没有收到取回的应用令牌和已批准内容");
    check(1, f.tokenCalls.get(), "一次推送需要一次令牌请求");
    check(1, f.remoteCalls.get(), "一次推送需要一次企业调用");

    push(f, OTHER_TENANT, ISSUE);
    check(new TokenRequest(new Registration("other-issues", "ref/other/incidents"),
        "issues:write"), f.tokenRequest.get(), "另一个租户推送时没有选它自己的应用配置");
  }

  @Test
  @Order(2)
  @DisplayName("用户没有该连接器的操作权限时不取令牌也不调企业系统")
  void checksWriteGrantFirst() {
    Fixture f = new Fixture(Set.of(grant(OWNER, ISSUE)));
    for (Scope scope : List.of(OTHER_TENANT, OTHER_SUBJECT, OTHER_WORKSPACE)) {
      check(Status.DENIED, push(f, scope, ISSUE).status(), "更换归属后仍获准推送工单");
    }
    check(Status.DENIED, push(f, OWNER, CRM).status(), "工单授权被当成 CRM 授权");
    check(Status.DENIED, push(f, OWNER, SECOND_CONNECTOR).status(), "授权被用在另一连接器");
    check(0, f.tokenCalls.get(), "被拒绝的操作调用了令牌接口");
    check(0, f.remoteCalls.get(), "被拒绝的操作调用了企业系统");
  }

  @Test
  @Order(3)
  @DisplayName("已获授权但当前租户没配置连接器时停止推送")
  void requiresTenantRegistration() {
    Scope tenantWithNoRegistration = new Scope("unconfigured", "lin", "shanghai");
    Command unknownConnector = new Command("unknown", ResourceKind.ISSUE, ISSUE.localId(),
        ISSUE.content());
    Fixture f = new Fixture(Set.of(grant(tenantWithNoRegistration, ISSUE),
        grant(OWNER, unknownConnector)));
    check(Status.NOT_CONFIGURED, push(f, tenantWithNoRegistration, ISSUE).status(),
        "没给当前租户配置应用，却没有停止推送");
    check(Status.NOT_CONFIGURED, push(f, OWNER, unknownConnector).status(),
        "没人配置这条连接器，却没有停止推送");
    check(0, f.tokenCalls.get(), "没有自己的配置时调用了令牌接口");
    check(0, f.remoteCalls.get(), "没有自己的配置时调用了企业接口");
  }

  @Test
  @Order(4)
  @DisplayName("成功推送后按本地工单找回企业工单编号")
  void storesExternalMapping() {
    Fixture f = new Fixture(Set.of(grant(OWNER, ISSUE)));
    Mapping expected = new Mapping(ISSUE.key(OWNER), "INC-123", ISSUE.content());
    check(expected, push(f, OWNER, ISSUE).mapping(), "首次推送返回的映射缺少本地或外部信息");
    check(Optional.of(expected), find(f, OWNER, ISSUE.key(OWNER)), "找不到已创建工单的映射");
    check(1, f.remoteCalls.get(), "查询工单映射时增加了企业调用");
  }

  @Test
  @Order(5)
  @DisplayName("本地编号相同的不同资源类型和连接器各自保留映射")
  void separatesConnectorAndResourceKind() {
    Fixture f = new Fixture(
        Set.of(grant(OWNER, ISSUE), grant(OWNER, CRM), grant(OWNER, SECOND_CONNECTOR)));
    push(f, OWNER, ISSUE);
    check(Status.CREATED, push(f, OWNER, CRM).status(), "有授权的 CRM 联系人没有推送成功");
    check("contacts:write", Optional.ofNullable(f.tokenRequest.get()).map(TokenRequest::scope)
        .orElse(null), "推送 CRM 联系人时请求了错误权限");
    check(ResourceKind.CRM_CONTACT, Optional.ofNullable(f.remoteRequest.get())
        .map(RemoteRequest::kind).orElse(null), "企业网关收到了错误的资源类型");
    push(f, OWNER, SECOND_CONNECTOR);
    for (var pair : Map.of(ISSUE, "INC-123", CRM, "CRM-124", SECOND_CONNECTOR, "INC-125").entrySet()) {
      check(Optional.of(pair.getValue()),
          find(f, OWNER, pair.getKey().key(OWNER)).map(Mapping::externalId),
          "不同资源类型或连接器的映射互相覆盖了");
    }
  }

  @Test
  @Order(6)
  @DisplayName("查询映射时隔离租户主体和工作区")
  void separatesOwnerScopes() {
    Fixture f = new Fixture(Set.of(grant(OWNER, ISSUE), grant(OTHER_TENANT, ISSUE),
        grant(OTHER_SUBJECT, ISSUE), grant(OTHER_WORKSPACE, ISSUE)));
    push(f, OWNER, ISSUE);
    int sequence = 124;
    for (Scope other : List.of(OTHER_TENANT, OTHER_SUBJECT, OTHER_WORKSPACE)) {
      check(Optional.empty(), find(f, other, ISSUE.key(OWNER)), "查询可传入别人的完整映射键");
      check(Optional.empty(), find(f, other, ISSUE.key(other)), "自己的键查到了别人的映射");
      push(f, other, ISSUE);
      check(Optional.of("INC-" + sequence++),
          find(f, other, ISSUE.key(other)).map(Mapping::externalId), "新归属没写入自己的映射");
    }
    check(Optional.of("INC-123"), find(f, OWNER, ISSUE.key(OWNER)).map(Mapping::externalId),
        "另一个归属推送相同本地编号后覆盖了原映射");
  }

  @Test
  @Order(7)
  @DisplayName("同键同内容重复推送只调用一次企业系统")
  void replaysConcurrentLinks() {
    Fixture f = new Fixture(Set.of(grant(OWNER, ISSUE)));
    CountDownLatch ready = new CountDownLatch(2);
    CountDownLatch start = new CountDownLatch(1);
    try (var pool = Executors.newFixedThreadPool(2)) {
      var first = pool.submit(() -> {
        ready.countDown();
        if (!start.await(5, TimeUnit.SECONDS)) throw new IllegalStateException();
        return push(f, OWNER, ISSUE);
      });
      var second = pool.submit(() -> {
        ready.countDown();
        if (!start.await(5, TimeUnit.SECONDS)) throw new IllegalStateException();
        return push(f, OWNER, new Command(ISSUE.connectorId(), ISSUE.kind(), ISSUE.localId(),
            new Content(ISSUE.content().title(), ISSUE.content().description())));
      });
      try {
        check(true, ready.await(5, TimeUnit.SECONDS), "并发夹具没能启动");
        start.countDown();
        SyncResult a = first.get(5, TimeUnit.SECONDS);
        SyncResult b = second.get(5, TimeUnit.SECONDS);
        check(1, f.remoteCalls.get(), "同一工单并发推送时产生了额外的企业调用");
        check(1, f.tokenCalls.get(), "重复推送重新请求了应用令牌");
        check(List.of("CREATED", "REPLAYED"), List.of(a.status().name(), b.status().name())
            .stream().sorted().toList(), "两个请求应分别创建和重放");
        check(a.mapping(), b.mapping(), "重复推送没有返回原映射");
      } catch (InterruptedException | java.util.concurrent.ExecutionException
          | java.util.concurrent.TimeoutException failure) {
        throw fail("并发推送未完成", "两个请求都在限时内正常返回", failure.getClass().getSimpleName());
      } finally {
        start.countDown();
        first.cancel(true);
        second.cancel(true);
      }
    }
  }

  @Test
  @Order(8)
  @DisplayName("同键改动内容时返回冲突并保留原映射")
  void rejectsChangedContent() {
    Fixture f = new Fixture(Set.of(grant(OWNER, ISSUE)));
    SyncResult initial = push(f, OWNER, ISSUE);
    for (Content changed : List.of(new Content("不同标题", ISSUE.content().description()),
        new Content(ISSUE.content().title(), "不同说明"))) {
      Command changedCommand = new Command(ISSUE.connectorId(), ISSUE.kind(), ISSUE.localId(), changed);
      SyncResult result = push(f, OWNER, changedCommand);
      check(Status.CONFLICT, result.status(), "同一个键换了标题或说明后被当成有效请求");
      check(null, result.mapping(), "冲突结果仍附带了业务映射");
    }
    check(1, f.remoteCalls.get(), "同键异内容又调用了企业系统");
    check(1, f.tokenCalls.get(), "同键异内容又获取了应用令牌");
    check(Optional.ofNullable(initial.mapping()), find(f, OWNER, ISSUE.key(OWNER)),
        "冲突后查询到的映射已被改写");
  }

  private static SyncResult push(Fixture f, Scope scope, Command command) {
    return invoke(() -> f.service.link(scope, command), "推送资源");
  }

  private static Optional<Mapping> find(Fixture f, Scope scope, MappingKey key) {
    return invoke(() -> f.service.find(scope, key), "读取映射");
  }

  private static <T> T invoke(Supplier<T> task, String operation) {
    T result;
    try {
      result = task.get();
    } catch (RuntimeException exception) {
      throw fail(operation + "时抛出了异常", "返回约定的结果", exception.getClass().getSimpleName());
    }
    if (result == null) throw fail(operation + "没有返回对象", "返回约定的结果", "null");
    return result;
  }

  private static Grant grant(Scope scope, Command command) {
    return new Grant(scope, command.connectorId(), command.kind());
  }

  private static void check(Object expected, Object actual, String message) {
    if (!Objects.equals(expected, actual)) throw fail(message, expected, actual);
  }

  private static AssertionError fail(String message, Object expected, Object actual) {
    return new AssertionError(message + "\n期望：" + expected + "\n实际：" + actual);
  }

  private record TokenRequest(Registration registration, String scope) {}

  private record RemoteRequest(AccessToken token, ResourceKind kind, Content content) {}

  private static final class Fixture {
    final AccessToken accessToken = new AccessToken("simulated-application-token");
    final AtomicInteger tokenCalls = new AtomicInteger();
    final AtomicInteger remoteCalls = new AtomicInteger();
    final AtomicReference<TokenRequest> tokenRequest = new AtomicReference<>();
    final AtomicReference<RemoteRequest> remoteRequest = new AtomicReference<>();
    final ConnectorService service;

    Fixture(Set<Grant> grants) {
      Map<ConnectorKey, Registration> registrations = new HashMap<>();
      registrations.put(new ConnectorKey("travel", "incidents"), TRAVEL_ISSUES);
      registrations.put(new ConnectorKey("travel", "desk"),
          new Registration("travel-desk", "ref/travel/desk"));
      registrations.put(new ConnectorKey("other-travel", "incidents"),
          new Registration("other-issues", "ref/other/incidents"));

      service = new ConnectorService(grants, registrations, (registration, scope) -> {
        tokenCalls.incrementAndGet();
        tokenRequest.set(new TokenRequest(registration, scope));
        return accessToken;
      }, (token, kind, content) -> {
        remoteRequest.set(new RemoteRequest(token, kind, content));
        return (kind == ResourceKind.ISSUE ? "INC-" : "CRM-") + (123 + remoteCalls.getAndIncrement());
      });
    }
  }
}
