package demo;

import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import javax.sql.DataSource;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/** 写两条数据，第二条失败：四种写法各留下什么。 */
public class HalfWritten {
    // region jdbc
    static void byHand(DataSource pool) throws SQLException {
        try (Connection connection = pool.getConnection();
                Statement sql = connection.createStatement()) {
            connection.setAutoCommit(false);
            try {
                sql.execute("insert into runs values ('r2', 'succeeded')");
                sql.execute("insert into events (run_id, type)"
                        + " values ('r2', '')");
                connection.commit();
            } catch (SQLException e) {
                connection.rollback();
                throw e;
            }
        }
    }
    // endregion jdbc

    // region template
    static void withTemplate(TransactionTemplate tx, Store store) {
        tx.executeWithoutResult(status -> {
            store.setStatus("r3", "succeeded");
            store.addEvent("r3", "");
        });
    }
    // endregion template

    // region annotation
    @Service
    static class Recorder {
        private final Store store;

        Recorder(Store store) {
            this.store = store;
        }

        @Transactional
        public void finish(String runId, String event) {
            store.setStatus(runId, "succeeded");
            store.addEvent(runId, event);
        }
    }
    // endregion annotation

    public static void main(String[] args) {
        try (var app = Demo.start(Recorder.class)) {
            Store store = app.getBean(Store.class);
            TransactionTemplate tx = app.getBean(TransactionTemplate.class);
            Recorder recorder = app.getBean(Recorder.class);

            System.out.println("① 没有事务：" + Demo.attempt(() -> {
                store.setStatus("r1", "succeeded");
                store.addEvent("r1", "");
            }));
            System.out.println("   r1：" + store.show("r1"));

            System.out.println("② 自己写 JDBC："
                    + Demo.attempt(() -> byHand(app.getBean(DataSource.class))));
            System.out.println("   r2：" + store.show("r2"));

            System.out.println("③ TransactionTemplate："
                    + Demo.attempt(() -> withTemplate(tx, store)));
            System.out.println("   r3：" + store.show("r3"));

            System.out.println("④ @Transactional："
                    + Demo.attempt(() -> recorder.finish("r4", "")));
            System.out.println("   r4：" + store.show("r4"));

            recorder.finish("r5", "run.completed");
            System.out.println("⑤ 都写成功时，r5：" + store.show("r5"));
        }
    }
}
