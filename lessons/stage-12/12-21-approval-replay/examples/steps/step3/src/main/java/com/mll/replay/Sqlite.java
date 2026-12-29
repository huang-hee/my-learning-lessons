package com.mll.replay;

import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;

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

    /** 把一行结果变成一个对象。 */
    @FunctionalInterface
    interface Mapper<T> {
        T map(ResultSet row) throws SQLException;
    }

    /** 执行一条查询，每一行交给 mapper。 */
    static <T> List<T> list(Connection db, String sql, Mapper<T> mapper, Object... values) throws SQLException {
        try (var query = db.prepareStatement(sql)) {
            for (int i = 0; i < values.length; i++) {
                query.setObject(i + 1, values[i]);
            }
            var found = new ArrayList<T>();
            try (var rows = query.executeQuery()) {
                while (rows.next()) found.add(mapper.map(rows));
            }
            return List.copyOf(found);
        }
    }

    /** 列的内容是 NULL 时返回 null。直接用 getLong 会得到 0。 */
    static Long nullableLong(ResultSet row, String column) throws SQLException {
        long value = row.getLong(column);
        return row.wasNull() ? null : value;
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
