package com.mll.lesson;

import java.io.IOException;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.locks.ReentrantLock;

/** 连接器：先看用户能不能做，再用应用身份去做，最后记下两边的编号。 */
final class ConnectorService {
    private final Set<Grant> grants;
    private final Map<ConnectorKey, Registration> registrations;
    private final EnterpriseGateway gateway;
    private final ConcurrentMap<MappingKey, Mapping> mappings = new ConcurrentHashMap<>();
    private final ConcurrentMap<MappingKey, ReentrantLock> locks = new ConcurrentHashMap<>();

    ConnectorService(Set<Grant> grants, Map<ConnectorKey, Registration> registrations,
            EnterpriseGateway gateway) {
        this.grants = Set.copyOf(grants);
        this.registrations = Map.copyOf(registrations);
        this.gateway = gateway;
    }

    // #region 推送资源
    /** 企业系统没有办成时抛出异常，不留下映射。 */
    SyncResult link(Scope scope, Command command) throws IOException, InterruptedException {
        if (!allowed(scope, command.connectorId(), command.kind())) {
            return new SyncResult(Status.DENIED, null);
        }
        Registration registration =
                registrations.get(new ConnectorKey(scope.tenantId(), command.connectorId()));
        if (registration == null) {
            return new SyncResult(Status.NOT_CONFIGURED, null);
        }

        MappingKey key = command.key(scope);
        var lock = locks.computeIfAbsent(key, any -> new ReentrantLock());
        lock.lockInterruptibly();
        try {
            Mapping existing = mappings.get(key);
            if (existing != null) {
                return existing.content().equals(command.content())
                        ? new SyncResult(Status.REPLAYED, existing)
                        : new SyncResult(Status.CONFLICT, null);
            }
            String externalId =
                    gateway.create(registration, command.kind(), key.operationId(), command.content());
            Mapping mapping = new Mapping(key, externalId, command.content());
            mappings.put(key, mapping);
            return new SyncResult(Status.CREATED, mapping);
        } finally {
            lock.unlock();
        }
    }
    // #endregion 推送资源

    // #region 查询映射
    Optional<Mapping> find(Scope scope, MappingKey key) {
        if (!scope.equals(key.scope()) || !allowed(scope, key.connectorId(), key.kind())) {
            return Optional.empty();
        }
        return Optional.ofNullable(mappings.get(key));
    }

    private boolean allowed(Scope scope, String connectorId, ResourceKind kind) {
        return grants.contains(new Grant(scope, connectorId, kind));
    }
    // #endregion 查询映射
}
