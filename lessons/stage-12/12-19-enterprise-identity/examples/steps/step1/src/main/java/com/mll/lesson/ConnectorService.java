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

    /** 企业系统没有办成时抛出异常，不留下映射。 */
    SyncResult link(Scope scope, Command command) throws IOException, InterruptedException {
        // TODO 第 4 步：查权限、查配置、查映射，都过了才建单
        throw new UnsupportedOperationException("第 4 步：还没有写 link");
    }

    Optional<Mapping> find(Scope scope, MappingKey key) {
        // TODO 第 4 步：只给有权限的归属查自己的映射
        throw new UnsupportedOperationException("第 4 步：还没有写 find");
    }
}
