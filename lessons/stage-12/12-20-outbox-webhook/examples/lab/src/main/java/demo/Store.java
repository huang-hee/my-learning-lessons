package demo;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;

/** 临时的 SQLite 文件，用完就删。 */
final class Store implements AutoCloseable {
    private final Path file;

    Store() throws IOException, SQLException {
        file = Files.createTempFile("mll-lab-", ".sqlite");
        try (var db = open()) {
            run(db, "CREATE TABLE approvals (external_id TEXT PRIMARY KEY, decision TEXT)");
            run(db, "CREATE TABLE outbox (event_id TEXT PRIMARY KEY, status TEXT DEFAULT 'pending', next_at INTEGER)");
        }
    }

    Connection open() throws SQLException {
        return DriverManager.getConnection("jdbc:sqlite:" + file);
    }

    static int run(Connection db, String sql) throws SQLException {
        try (var statement = db.createStatement()) {
            return statement.executeUpdate(sql);
        }
    }

    int count(String table) throws SQLException {
        try (var db = open(); var statement = db.createStatement();
                var row = statement.executeQuery("SELECT count(*) FROM " + table)) {
            return row.next() ? row.getInt(1) : 0;
        }
    }

    @Override
    public void close() throws IOException {
        Files.deleteIfExists(file);
    }
}
