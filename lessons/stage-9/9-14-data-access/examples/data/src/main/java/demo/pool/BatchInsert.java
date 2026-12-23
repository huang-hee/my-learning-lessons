package demo.pool;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.SQLException;

/** 同样写 5000 行，一条一条发，和攒起来一起发。 */
public class BatchInsert {
    private static final int ROWS = 5000;

    public static void main(String[] args) throws SQLException {
        try (Connection connection = DriverManager.getConnection(
                System.getenv("SPRING_DATASOURCE_URL"),
                System.getenv("SPRING_DATASOURCE_USERNAME"),
                System.getenv("SPRING_DATASOURCE_PASSWORD"))) {
            run(connection, "create table messages (id text primary key, content text)");
            connection.setAutoCommit(false);
            // 第一轮要加载类、预热，不算数
            for (int round = 0; round < 3; round++) {
                boolean show = round == 2;
                insert(connection, false, show);
                insert(connection, true, show);
            }
        }
    }

    private static void insert(Connection connection, boolean batch, boolean show) throws SQLException {
        run(connection, "truncate messages");
        long start = System.nanoTime();
        try (PreparedStatement insert = connection.prepareStatement("insert into messages values (?, ?)")) {
            for (int i = 0; i < ROWS; i++) {
                insert.setString(1, "m" + i);
                insert.setString(2, "第 " + i + " 条");
                if (batch) insert.addBatch();
                else insert.executeUpdate();
            }
            if (batch) insert.executeBatch();
        }
        connection.commit();
        long used = (System.nanoTime() - start) / 1_000_000;
        if (show) System.out.printf("%s：%d 行，%d 毫秒%n", batch ? "批处理" : "逐条执行", ROWS, used);
    }

    private static void run(Connection connection, String sql) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement(sql)) {
            statement.execute();
        }
    }
}
