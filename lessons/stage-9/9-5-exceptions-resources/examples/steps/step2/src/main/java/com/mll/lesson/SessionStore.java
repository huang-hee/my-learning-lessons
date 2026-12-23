package com.mll.lesson;

import java.sql.SQLException;

/** 存会话的数据库，每个方法对应一条 SQL。用法和 JDBC 一样：先 begin，再写入，最后 commit 或 rollback。 */
public interface SessionStore {
    void begin() throws SQLException;

    void insert(Session session) throws SQLException;

    void commit() throws SQLException;

    void rollback() throws SQLException;
}
