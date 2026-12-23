package com.mll.lesson;

/** 一次写入。没有提交就关闭时自动回滚，配合 try-with-resources 使用。 */
public final class ImportBatch implements AutoCloseable {
    private final SessionStore store;
    private boolean finished;

    public ImportBatch(SessionStore store) {
        this.store = store;
    }

    public void add(Session session) {}

    public void commit() {}

    @Override
    public void close() {}
}
