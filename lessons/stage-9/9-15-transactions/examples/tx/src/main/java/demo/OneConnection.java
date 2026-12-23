package demo;

import com.zaxxer.hikari.HikariDataSource;
import org.springframework.stereotype.Service;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** 连接池里只有一个连接时，REQUIRES_NEW 自己等自己。 */
public class OneConnection {
    // region services
    @Service
    static class Audit {
        private final Store store;

        Audit(Store store) {
            this.store = store;
        }

        @Transactional(propagation = Propagation.REQUIRES_NEW)
        public void write(String runId) {
            store.setStatus(runId, "写入");
        }
    }

    @Service
    static class Runs {
        private final Store store;
        private final Audit audit;
        private final HikariDataSource pool;

        Runs(Store store, Audit audit, HikariDataSource pool) {
            this.store = store;
            this.audit = audit;
            this.pool = pool;
        }

        @Transactional
        public void finish(String runId) {
            store.setStatus(runId, "succeeded");
            System.out.println("   外层占着的连接："
                    + pool.getHikariPoolMXBean().getActiveConnections());
            audit.write("audit-" + runId);
        }
    }
    // endregion services

    public static void main(String[] args) {
        for (int size = 1; size <= 2; size++) {
            System.out.println("连接池最多 " + size + " 个连接");
            String[] options = {
                "--spring.datasource.hikari.maximum-pool-size=" + size,
                // 默认要等 30 秒
                "--spring.datasource.hikari.connection-timeout=1000"
            };
            try (var app = Demo.start(options, Audit.class, Runs.class)) {
                String runId = "r" + size;
                try {
                    app.getBean(Runs.class).finish(runId);
                    System.out.println("   写好了");
                } catch (CannotCreateTransactionException e) {
                    System.out.println("   " + e.getMessage());
                    System.out.println("   " + e.getCause().getMessage());
                }
                System.out.println("   " + runId + "："
                        + app.getBean(Store.class).show(runId));
            }
        }
    }
}
