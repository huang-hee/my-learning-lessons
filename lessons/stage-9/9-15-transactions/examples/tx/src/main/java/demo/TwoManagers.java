package demo;

import com.zaxxer.hikari.HikariDataSource;
import javax.sql.DataSource;
import org.springframework.boot.jdbc.DataSourceBuilder;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 两个数据库、两个事务管理器，注解用错了一个。 */
public class TwoManagers {
    // region config
    @Configuration
    static class TwoDatabases {
        @Bean
        @Primary
        DataSource runsDatabase(Environment env) {
            return open(env);
        }

        @Bean(defaultCandidate = false)
        DataSource billingDatabase(Environment env) {
            return open(env);
        }

        @Bean
        @Primary
        JdbcTransactionManager runsTx(DataSource runsDatabase) {
            return new JdbcTransactionManager(runsDatabase);
        }

        @Bean
        JdbcTransactionManager billingTx(Environment env) {
            return new JdbcTransactionManager(billingDatabase(env));
        }
    }
    // endregion config

    /** 示例里两个连接池连的是同一个库，不影响要看的现象。 */
    private static HikariDataSource open(Environment env) {
        return DataSourceBuilder.create()
                .type(HikariDataSource.class)
                .url(env.getRequiredProperty("spring.datasource.url"))
                .username(env.getRequiredProperty("spring.datasource.username"))
                .password(env.getRequiredProperty("spring.datasource.password"))
                .build();
    }

    // region service
    @Service
    static class Runs {
        private final Store store;

        Runs(Store store) {
            this.store = store;
        }

        @Transactional("billingTx")
        public void wrongManager(String runId) {
            NotProxied.probe("用了 billingTx");
            store.setStatus(runId, "succeeded");
            throw new IllegalStateException();
        }

        @Transactional("runsTx")
        public void rightManager(String runId) {
            NotProxied.probe("用了 runsTx");
            store.setStatus(runId, "succeeded");
            throw new IllegalStateException();
        }
    }
    // endregion service

    public static void main(String[] args) {
        try (var app = Demo.start(TwoDatabases.class, Runs.class)) {
            Runs runs = app.getBean(Runs.class);
            Store store = app.getBean(Store.class);
            Demo.attempt(() -> runs.wrongManager("r1"));
            System.out.println("        r1：" + store.show("r1"));
            Demo.attempt(() -> runs.rightManager("r2"));
            System.out.println("        r2：" + store.show("r2"));
        }
    }
}
