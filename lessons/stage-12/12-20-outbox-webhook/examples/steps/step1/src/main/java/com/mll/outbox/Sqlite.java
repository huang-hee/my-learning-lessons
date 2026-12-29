package com.mll.outbox;

import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;

/** 打开数据库、执行带参数的 SQL。已经写好。 */
record Sqlite(Path file) {
    /** 每次打开一个新连接。连接默认逐条自动提交。 */
    Connection open() throws SQLException {
        return DriverManager.getConnection("jdbc:sqlite:" + file.toAbsolutePath());
    }

    void initialize(String... definitions) throws SQLException {
        try (var db = open(); var sql = db.createStatement()) {
            for (String definition : definitions) {
                sql.executeUpdate(definition);
            }
        }
    }

    /** 执行一条写入，? 依次换成 values，返回改了几行。 */
    static int write(Connection db, String sql, Object... values) throws SQLException {
        try (var query = db.prepareStatement(sql)) {
            for (int i = 0; i < values.length; i++) {
                query.setObject(i + 1, values[i]);
            }
            return query.executeUpdate();
        }
    }

    /** 撤销事务。撤销本身也失败时，把它挂在原来的错误上，不盖掉原因。 */
    static void rollback(Connection db, Exception failure) {
        try {
            db.rollback();
        } catch (SQLException rollbackFailure) {
            failure.addSuppressed(rollbackFailure);
        }
    }
}
