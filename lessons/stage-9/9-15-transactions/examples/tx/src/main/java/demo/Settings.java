package demo;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/** 隔离级别、只读、超时，在 Spring 这一侧怎么设。 */
public class Settings {
    // region inner
    @Service
    static class Reports {
        private final Store store;
        private final JdbcClient jdbc;

        Reports(Store store, JdbcClient jdbc) {
            this.store = store;
            this.jdbc = jdbc;
        }

        @Transactional(isolation = Isolation.REPEATABLE_READ)
        public String level() {
            return jdbc.sql("show transaction_isolation")
                    .query(String.class).single();
        }

        @Transactional(readOnly = true)
        public void writeInReadOnly() {
            store.setStatus("r1", "running");
        }

        @Transactional(timeout = 1)
        public void slow() {
            jdbc.sql("select pg_sleep(5)::text").query(String.class).single();
        }
    }
    // endregion inner

    // region outer
    @Service
    static class Runs {
        private final Reports reports;

        Runs(Reports reports) {
            this.reports = reports;
        }

        @Transactional
        public String levelInside() {
            return reports.level();
        }
    }
    // endregion outer

    public static void main(String[] args) {
        try (var app = Demo.start(Reports.class, Runs.class)) {
            Reports reports = app.getBean(Reports.class);
            System.out.println("直接调用 level()：" + reports.level());
            System.out.println("外面已有事务时：" + app.getBean(Runs.class).levelInside());
            System.out.println("只读事务里写入：" + reason(reports::writeInReadOnly));
            long start = System.nanoTime();
            String stopped = reason(reports::slow);
            System.out.println("查询 5 秒，限时 1 秒：" + stopped + "，用了 "
                    + (System.nanoTime() - start) / 100_000_000 / 10.0 + " 秒");
        }
    }

    private static String reason(Runnable work) {
        try {
            work.run();
            return "正常返回";
        } catch (RuntimeException e) {
            return e.getCause().getMessage();
        }
    }
}
