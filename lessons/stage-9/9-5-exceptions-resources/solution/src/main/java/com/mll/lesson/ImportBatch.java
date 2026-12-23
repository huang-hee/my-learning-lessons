package com.mll.lesson;

import java.sql.SQLException;

/** 一次写入。没有提交就关闭时自动回滚，配合 try-with-resources 使用。 */
public final class ImportBatch implements AutoCloseable {
    private final SessionStore store;
    private boolean finished;

    // region batch
    public ImportBatch(SessionStore store) {
        this.store = store;
        try {
            store.begin();
        } catch (SQLException e) {
            throw unavailable("开始写入失败", e);
        }
    }

    public void add(Session session) {
        try {
            store.insert(session);
        } catch (SQLException e) {
            throw unavailable("写入会话 " + session.id() + " 失败", e);
        }
    }

    public void commit() {
        try {
            store.commit();
        } catch (SQLException e) {
            throw unavailable("提交失败", e);
        }
        finished = true;
    }

    @Override
    public void close() {
        if (finished) return;
        finished = true;
        try {
            store.rollback();
        } catch (SQLException e) {
            throw unavailable("回滚失败", e);
        }
    }

    private static AgentException unavailable(String message, SQLException cause) {
        return new AgentException(ErrorCode.STORE_UNAVAILABLE, message, cause);
    }
    // endregion batch
}
