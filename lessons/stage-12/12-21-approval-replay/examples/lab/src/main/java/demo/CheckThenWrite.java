package demo;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;

/** 两个进程同时收到 evt-1。先查有没有、没有再写，和直接写、让主键来判断。 */
public class CheckThenWrite {
    /** 让两边在「查完、还没写」的地方会合。真实系统里靠运气，这里每次都撞上。 */
    static final CyclicBarrier CHECKED = new CyclicBarrier(2);

    // #region check
    static void checkThenWrite(Path file) throws Exception {
        boolean seen;
        try (var db = open(file); var query = db.createStatement();
                var row = query.executeQuery("SELECT 1 FROM inbox WHERE event_id = 'evt-1'")) {
            seen = row.next();
        }
        CHECKED.await();
        if (seen) return;
        try (var db = open(file)) {
            run(db, "INSERT INTO inbox VALUES ('evt-1') ON CONFLICT DO NOTHING");
            run(db, "UPDATE tickets SET changes = changes + 1");
        }
    }
    // #endregion check

    // #region write
    static void writeThenLook(Path file) throws Exception {
        try (var db = open(file)) {
            db.setAutoCommit(false);
            int inserted = run(db, "INSERT INTO inbox VALUES ('evt-1') ON CONFLICT DO NOTHING");
            if (inserted == 1) run(db, "UPDATE tickets SET changes = changes + 1");
            db.commit();
        }
    }
    // #endregion write

    interface Receive {
        void run(Path file) throws Exception;
    }

    static void twice(String title, Receive receive) throws Exception {
        Path file = Files.createTempFile("mll-check-", ".sqlite");
        try {
            try (var db = open(file)) {
                run(db, "CREATE TABLE inbox (event_id TEXT PRIMARY KEY)");
                run(db, "CREATE TABLE tickets (changes INTEGER NOT NULL)");
                run(db, "INSERT INTO tickets VALUES (0)");
            }
            try (var pool = Executors.newFixedThreadPool(2)) {
                var first = pool.submit(() -> {
                    receive.run(file);
                    return null;
                });
                var second = pool.submit(() -> {
                    receive.run(file);
                    return null;
                });
                first.get();
                second.get();
            }
            try (var db = open(file); var query = db.createStatement();
                    var row = query.executeQuery("SELECT changes FROM tickets")) {
                row.next();
                System.out.println(title + "：工单改了 " + row.getInt(1) + " 次");
            }
        } finally {
            Files.deleteIfExists(file);
        }
    }

    static Connection open(Path file) throws SQLException {
        return DriverManager.getConnection("jdbc:sqlite:" + file.toAbsolutePath());
    }

    static int run(Connection db, String sql) throws SQLException {
        try (var statement = db.createStatement()) {
            return statement.executeUpdate(sql);
        }
    }

    public static void main(String[] args) throws Exception {
        twice("先查再写　　　　　", CheckThenWrite::checkThenWrite);
        twice("直接写，看写没写成", CheckThenWrite::writeThenLook);
    }
}
