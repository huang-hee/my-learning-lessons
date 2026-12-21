package com.mll.lesson;

import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

public final class App {
  public static void main(String[] args) {
    Scope owner = new Scope("travel", "lin", "shanghai");
    Scope guest = new Scope("travel", "wang", "shanghai");
    int[] calls = {0};
    ConnectorService service = new ConnectorService(
        Set.of(new Grant(owner, "incidents", ResourceKind.ISSUE),
            new Grant(owner, "incidents", ResourceKind.CRM_CONTACT)),
        Map.of(new ConnectorKey("travel", "incidents"),
            new Registration("travel-issues", "ref/travel/incidents")),
        (registration, scope) -> new AccessToken("classroom-token"),
        (token, kind, content) ->
            (kind == ResourceKind.ISSUE ? "INC-" : "CRM-") + (123 + calls[0]++));
    Command command = new Command("incidents", ResourceKind.ISSUE, "WO-1001",
        new Content("上海住宿超标复核", "每晚 680 元，超过上限 30 元，请补充说明。"));

    System.out.println("第 1 幕　同事尝试推送工单");
    System.out.printf("结果=%s，企业调用=%d%n", service.link(guest, command).status(), calls[0]);

    System.out.println("第 2 幕　推送后从映射查企业编号");
    SyncResult first = service.link(owner, command);
    String externalId = service.find(owner, command.key(owner))
        .map(Mapping::externalId).orElse("暂无映射");
    System.out.printf("%s → %s，结果=%s%n", command.localId(), externalId, first.status());
    System.out.printf("同事可见=%s%n", service.find(guest, command.key(guest)).isPresent());

    System.out.println("第 3 幕　同键重发与改动内容");
    SyncResult replay = service.link(owner, command);
    Command changed = new Command(command.connectorId(), command.kind(), command.localId(),
        new Content(command.content().title(), "改成了另一份说明。"));
    SyncResult conflict = service.link(owner, changed);
    System.out.printf("原请求=%s，改内容=%s，企业调用总数=%d%n",
        replay.status(), conflict.status(), calls[0]);

    System.out.println("第 4 幕　同一连接器推送 CRM 联系人");
    Command contact = new Command("incidents", ResourceKind.CRM_CONTACT, "CONTACT-7",
        new Content("运营部差旅联系人", "待复核"));
    service.link(owner, contact);
    String remoteContact = service.find(owner, contact.key(owner))
        .map(Mapping::externalId).orElse("暂无映射");
    System.out.printf("%s → %s%n", contact.localId(), remoteContact);
  }
}

// #region 归属与资源键
record Scope(String tenantId, String subjectId, String workspaceId) {}

record ConnectorKey(String tenantId, String connectorId) {}

record Grant(Scope scope, String connectorId, ResourceKind kind) {}

record MappingKey(Scope scope, String connectorId, ResourceKind kind, String localId) {}

record Content(String title, String description) {}

record Command(String connectorId, ResourceKind kind, String localId, Content content) {
  MappingKey key(Scope scope) {
    return new MappingKey(scope, connectorId, kind, localId);
  }
}
// #endregion 归属与资源键

enum ResourceKind {
  ISSUE("issues:write"),
  CRM_CONTACT("contacts:write");

  private final String writeScope;

  ResourceKind(String writeScope) {
    this.writeScope = writeScope;
  }

  String writeScope() {
    return writeScope;
  }
}

// #region 应用凭据接口
record Registration(String clientId, String credentialRef) {}

record AccessToken(String value) {
  @Override
  public String toString() {
    return "AccessToken[已隐藏]";
  }
}

interface TokenProvider {
  AccessToken issue(Registration registration, String scope);
}

interface EnterpriseGateway {
  String create(AccessToken token, ResourceKind kind, Content content);
}
// #endregion 应用凭据接口

record Mapping(MappingKey key, String externalId, Content content) {}

enum Status {
  NOT_IMPLEMENTED, DENIED, NOT_CONFIGURED, CREATED, REPLAYED, CONFLICT
}

record SyncResult(Status status, Mapping mapping) {}

final class ConnectorService {
  private final Set<Grant> grants;
  private final Map<ConnectorKey, Registration> registrations;
  private final TokenProvider tokenProvider;
  private final EnterpriseGateway gateway;
  private final Map<MappingKey, Mapping> mappings = new HashMap<>();

  ConnectorService(Set<Grant> grants, Map<ConnectorKey, Registration> registrations,
      TokenProvider tokenProvider, EnterpriseGateway gateway) {
    this.grants = Set.copyOf(grants);
    this.registrations = Map.copyOf(registrations);
    this.tokenProvider = tokenProvider;
    this.gateway = gateway;
  }

  // #region 推送资源
  synchronized SyncResult link(Scope scope, Command command) {
    if (!grants.contains(new Grant(scope, command.connectorId(), command.kind()))) {
      return new SyncResult(Status.DENIED, null);
    }

    Registration registration = registrations.get(
        new ConnectorKey(scope.tenantId(), command.connectorId()));
    if (registration == null) {
      return new SyncResult(Status.NOT_CONFIGURED, null);
    }

    Mapping existing = mappings.get(command.key(scope));
    if (existing != null) {
      if (existing.content().equals(command.content())) {
        return new SyncResult(Status.REPLAYED, existing);
      }
      return new SyncResult(Status.CONFLICT, null);
    }

    AccessToken token = tokenProvider.issue(registration, command.kind().writeScope());
    String externalId = gateway.create(token, command.kind(), command.content());
    Mapping mapping = new Mapping(command.key(scope), externalId, command.content());
    // #region 保存映射
    mappings.put(mapping.key(), mapping);
    // #endregion 保存映射
    return new SyncResult(Status.CREATED, mapping);
  }
  // #endregion 推送资源

  // #region 查询映射
  synchronized Optional<Mapping> find(Scope scope, MappingKey key) {
    if (!scope.equals(key.scope())
        || !grants.contains(new Grant(scope, key.connectorId(), key.kind()))) {
      return Optional.empty();
    }
    return Optional.ofNullable(mappings.get(key));
  }
  // #endregion 查询映射
}
