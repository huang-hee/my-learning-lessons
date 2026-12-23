package demo.pool;

import com.zaxxer.hikari.HikariDataSource;
import com.zaxxer.hikari.HikariPoolMXBean;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import javax.sql.DataSource;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/** 连接借了不还会怎样，以及连接池省下了什么。 */
@SpringBootApplication
public class LeakedConnections {
    // region leaky
    static long leaky(DataSource dataSource) throws SQLException {
        Connection connection = dataSource.getConnection();
        String sql = "select count(*) from pg_tables";
        PreparedStatement query = connection.prepareStatement(sql);
        ResultSet rows = query.executeQuery();
        rows.next();
        return rows.getLong(1);
    }
    // endregion leaky

    // region safe
    static long safe(DataSource dataSource) throws SQLException {
        String sql = "select count(*) from pg_tables";
        try (Connection connection = dataSource.getConnection();
                PreparedStatement query = connection.prepareStatement(sql);
                ResultSet rows = query.executeQuery()) {
            rows.next();
            return rows.getLong(1);
        }
    }
    // endregion safe

    public static void main(String[] args) throws Exception {
        String[] options = {
            "--spring.datasource.hikari.maximum-pool-size=3",
            "--spring.datasource.hikari.minimum-idle=0",
            "--spring.datasource.hikari.connection-timeout=3000",
            "--spring.datasource.hikari.leak-detection-threshold=2000"
        };
        System.out.println("① 用完不关，连接池最多 3 个连接");
        try (var app = SpringApplication.run(LeakedConnections.class, options)) {
            HikariDataSource pool = app.getBean(HikariDataSource.class);
            for (int i = 1; i <= 4; i++) {
                try {
                    leaky(pool);
                    print("第 " + i + " 次", pool);
                } catch (SQLException e) {
                    System.out.println("   第 " + i + " 次  " + e.getMessage());
                }
            }
        }
        System.out.println("② 用 try-with-resources");
        try (var app = SpringApplication.run(LeakedConnections.class, options)) {
            HikariDataSource pool = app.getBean(HikariDataSource.class);
            for (int i = 1; i <= 100; i++) {
                safe(pool);
            }
            print("第 100 次", pool);

            long start = System.nanoTime();
            for (int i = 0; i < 100; i++) {
                safe(pool);
            }
            System.out.println("③ 查询 100 次，从连接池借：" + millis(start) + " 毫秒");
            start = System.nanoTime();
            for (int i = 0; i < 100; i++) {
                try (Connection fresh = DriverManager.getConnection(
                        pool.getJdbcUrl(), pool.getUsername(), pool.getPassword())) {
                    fresh.prepareStatement("select count(*) from pg_tables").executeQuery();
                }
            }
            System.out.println("   查询 100 次，每次新建连接：" + millis(start) + " 毫秒");
        }
    }

    private static void print(String title, HikariDataSource dataSource) {
        HikariPoolMXBean pool = dataSource.getHikariPoolMXBean();
        System.out.println("   " + title + "  借出 " + pool.getActiveConnections()
                + "，空闲 " + pool.getIdleConnections());
    }

    private static long millis(long start) {
        return (System.nanoTime() - start) / 1_000_000;
    }
}
