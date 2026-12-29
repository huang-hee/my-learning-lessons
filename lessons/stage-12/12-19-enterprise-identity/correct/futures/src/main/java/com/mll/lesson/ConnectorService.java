package com.mll.lesson;

import java.io.IOException;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.ExecutionException;

/** 连接器：先看用户能不能做，再用应用身份去做，最后记下两边的编号。 */
final class ConnectorService {
    private final Set<Grant> grants;
    private final Map<ConnectorKey, Registration> registrations;
    private final EnterpriseGateway gateway;
    private final ConcurrentMap<MappingKey, CompletableFuture<Mapping>> mappings = new ConcurrentHashMap<>();

    ConnectorService(Set<Grant> grants, Map<ConnectorKey, Registration> registrations,
            EnterpriseGateway gateway) {
        this.grants = Set.copyOf(grants);
        this.registrations = Map.copyOf(registrations);
        this.gateway = gateway;
    }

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
        var mine = new CompletableFuture<Mapping>();
        var before = mappings.putIfAbsent(key, mine);
        if (before != null) {
            Mapping existing;
            try {
                existing = before.get();
            } catch (ExecutionException failure) {
                throw new EnterpriseException(503, "同时进行的那次推送没有成功");
            }
            return existing.content().equals(command.content())
                    ? new SyncResult(Status.REPLAYED, existing) : new SyncResult(Status.CONFLICT, null);
        }
        try {
            var mapping = new Mapping(key,
                    gateway.create(registration, command.kind(), key.operationId(), command.content()),
                    command.content());
            mine.complete(mapping);
            return new SyncResult(Status.CREATED, mapping);
        } catch (IOException | InterruptedException | RuntimeException failure) {
            mappings.remove(key, mine);
            mine.completeExceptionally(failure);
            throw failure;
        }
    }

    Optional<Mapping> find(Scope scope, MappingKey key) {
        if (!scope.equals(key.scope()) || !allowed(scope, key.connectorId(), key.kind())) {
            return Optional.empty();
        }
        var saved = mappings.get(key);
        return saved == null || !saved.isDone() || saved.isCompletedExceptionally()
                ? Optional.empty() : Optional.of(saved.join());
    }

    private boolean allowed(Scope scope, String connectorId, ResourceKind kind) {
        return grants.contains(new Grant(scope, connectorId, kind));
    }
}
