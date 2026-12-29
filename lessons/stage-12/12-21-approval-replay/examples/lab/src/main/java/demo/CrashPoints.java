package demo;

import java.io.File;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;

/** 真的起一个子进程去投递，让它在三个不同的地方突然退出，再重启一次，看最后剩下什么。 */
public class CrashPoints {
    // #region deliver
    static void deliver(Path file, String crashAt) throws SQLException {
        try (var workbench = open(file)) {
            workbench.setAutoCommit(false);
            if (run(workbench, "INSERT INTO inbox VALUES ('evt-1') ON CONFLICT DO NOTHING") == 1) {
                run(workbench, "UPDATE tickets SET changes = changes + 1");
                run(workbench, "INSERT INTO audit VALUES ('applied')");
            }
            exitIf(crashAt, "提交之前");
            workbench.commit();
        }
        exitIf(crashAt, "提交之后，回答之前");
        try (var connector = open(file)) {
            exitIf(crashAt, "收到回答，记下之前");
            run(connector, "UPDATE rounds SET status = 'delivered'");
        }
    }

    /** halt 立刻结束进程，finally 和 close 都不会执行，和被 kill -9 一样。 */
    static void exitIf(String crashAt, String here) {
        if (crashAt.equals(here)) Runtime.getRuntime().halt(137);
    }
    // #endregion deliver

    static String state(Path file) throws SQLException {
        try (var db = open(file)) {
            return "工单改了 " + one(db, "SELECT changes FROM tickets") + " 次，审计 "
                    + one(db, "SELECT count(*) FROM audit") + " 条，投递 " + one(db, "SELECT status FROM rounds");
        }
    }

    static void inNewProcess(Path file, int point) throws Exception {
        String classes = String.join(File.pathSeparator, location(CrashPoints.class), location(org.sqlite.JDBC.class),
                location(org.slf4j.LoggerFactory.class), location(Class.forName("org.slf4j.impl.StaticLoggerBinder")));
        int exit = new ProcessBuilder(Path.of(System.getProperty("java.home"), "bin", "java").toString(),
                "-cp", classes, "demo.CrashPoints", file.toString(), Integer.toString(point))
                .inheritIO().start().waitFor();
        int expected = POINTS[point].equals("不退出") ? 0 : 137;
        if (exit != expected) throw new IllegalStateException("子进程的退出码是 " + exit);
    }

    static final String[] POINTS = {"提交之前", "提交之后，回答之前", "收到回答，记下之前", "不退出"};

    public static void main(String[] args) throws Exception {
        if (args.length == 2) {
            deliver(Path.of(args[0]), POINTS[Integer.parseInt(args[1])]);
            return;
        }
        for (int i = 0; i < 3; i++) {
            Path file = Files.createTempFile("mll-crash-", ".sqlite");
            try {
                try (var db = open(file)) {
                    run(db, "CREATE TABLE inbox (event_id TEXT PRIMARY KEY)");
                    run(db, "CREATE TABLE tickets (changes INTEGER NOT NULL)");
                    run(db, "INSERT INTO tickets VALUES (0)");
                    run(db, "CREATE TABLE audit (action TEXT NOT NULL)");
                    run(db, "CREATE TABLE rounds (status TEXT NOT NULL)");
                    run(db, "INSERT INTO rounds VALUES ('pending')");
                }
                System.out.println("在「" + POINTS[i] + "」退出");
                inNewProcess(file, i);
                System.out.println("  退出时：" + state(file));
                inNewProcess(file, 3);
                System.out.println("  再投后：" + state(file));
            } finally {
                Files.deleteIfExists(Path.of(file + "-journal"));
                Files.deleteIfExists(file);
            }
        }
    }

    static String location(Class<?> type) throws Exception {
        return Path.of(type.getProtectionDomain().getCodeSource().getLocation().toURI()).toString();
    }

    static Connection open(Path file) throws SQLException {
        return DriverManager.getConnection("jdbc:sqlite:" + file.toAbsolutePath());
    }

    static int run(Connection db, String sql) throws SQLException {
        try (var statement = db.createStatement()) {
            return statement.executeUpdate(sql);
        }
    }

    static String one(Connection db, String sql) throws SQLException {
        try (var query = db.createStatement(); var row = query.executeQuery(sql)) {
            row.next();
            return row.getString(1);
        }
    }
}
