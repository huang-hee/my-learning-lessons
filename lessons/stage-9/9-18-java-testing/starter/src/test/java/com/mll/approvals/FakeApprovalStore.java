package com.mll.approvals;

import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

/** 用 Map 存的假仓储，规则和 JdbcApprovalStore 一样。 */
class FakeApprovalStore implements ApprovalStore {
    private final Map<String, Approval> rows = new ConcurrentHashMap<>();

    @Override
    public void insert(Approval approval) {
        rows.put(approval.id(), approval);
    }

    @Override
    public Optional<Approval> find(String id) {
        return Optional.ofNullable(rows.get(id));
    }

    @Override
    public boolean decide(String id, Approval.Status status) {
        Approval before = rows.get(id);
        if (before == null || before.status() != Approval.Status.PENDING) return false;
        return rows.replace(id, before, before.with(status));
    }

    @Override
    public List<Approval> pending(String ownerId, Instant now) {
        return rows.values().stream()
                .filter(row -> row.ownerId().equals(ownerId))
                .filter(row -> row.status() == Approval.Status.PENDING)
                .filter(row -> row.expiresAt().isAfter(now))
                .sorted(Comparator.comparing(Approval::expiresAt))
                .toList();
    }
}
