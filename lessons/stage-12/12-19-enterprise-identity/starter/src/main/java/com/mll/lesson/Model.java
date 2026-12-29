package com.mll.lesson;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;

// 这节课用到的数据类型，都已经写好。

// #region 归属与授权
/** 工作台已经验证过的归属：哪个租户的哪个人，在哪个工作区。 */
record Scope(String tenantId, String subjectId, String workspaceId) {}

/** 一条授权：这个归属可以通过这个连接器写这类资源。 */
record Grant(Scope scope, String connectorId, ResourceKind kind) {}
// #endregion 归属与授权

// #region 应用配置
/** 找应用配置用的键：同名的连接器，每个租户各装各的。 */
record ConnectorKey(String tenantId, String connectorId) {}

/** 一次安装的应用凭据，由企业系统的管理员登记后发下来。 */
record Registration(String clientId, String clientSecret) {
    @Override
    public String toString() {
        return "Registration[clientId=" + clientId + ", clientSecret=***]";
    }
}
// #endregion 应用配置

// #region 资源类型
/** 两类资源，各有自己的 OAuth 权限和接口地址。 */
enum ResourceKind {
    ISSUE("issues:write", "/api/issues"),
    CRM_CONTACT("contacts:write", "/api/contacts");

    private final String writeScope;
    private final String path;

    ResourceKind(String writeScope, String path) {
        this.writeScope = writeScope;
        this.path = path;
    }

    String writeScope() {
        return writeScope;
    }

    String path() {
        return path;
    }
}
// #endregion 资源类型

// #region 映射键
/** 一次推送要写进企业系统的内容。 */
record Content(String title, String description) {}

record Command(String connectorId, ResourceKind kind, String localId, Content content) {
    MappingKey key(Scope scope) {
        return new MappingKey(scope, connectorId, kind, localId);
    }
}

/** 本地资源的完整编号。四样都相同，才是同一个资源。 */
record MappingKey(Scope scope, String connectorId, ResourceKind kind, String localId) {
    /** 由键算出的操作编号：同一个资源不管重试几次、进程有没有重启，都是同一个。 */
    String operationId() {
        List<String> fields = List.of(scope.tenantId(), scope.subjectId(), scope.workspaceId(),
                connectorId, kind.name(), localId);
        StringBuilder text = new StringBuilder();
        // 带上长度再拼，"a"+"bc" 和 "ab"+"c" 才不会拼成同一串
        for (String field : fields) {
            text.append(field.length()).append(':').append(field);
        }
        return UUID.nameUUIDFromBytes(text.toString().getBytes(StandardCharsets.UTF_8)).toString();
    }
}

record Mapping(MappingKey key, String externalId, Content content) {}
// #endregion 映射键

// #region 推送结果
enum Status {
    /** 用户没有这个连接器的操作权限 */
    DENIED,
    /** 当前租户没有安装这个连接器 */
    NOT_CONFIGURED,
    /** 企业系统里新建了一条 */
    CREATED,
    /** 之前推送过，内容相同，返回原来的映射 */
    REPLAYED,
    /** 之前推送过，内容不同 */
    CONFLICT
}

/** mapping 只在 CREATED 和 REPLAYED 时有值。 */
record SyncResult(Status status, Mapping mapping) {}
// #endregion 推送结果
