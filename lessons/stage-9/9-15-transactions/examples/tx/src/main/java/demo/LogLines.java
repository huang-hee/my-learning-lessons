package demo;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** 打开事务日志，看创建、加入、挂起、提交、回滚各长什么样。 */
public class LogLines {
    // region events
    @Service
    static class Events {
        private final Store store;

        Events(Store store) {
            this.store = store;
        }

        @Transactional
        public void append(String runId, String type) {
            store.addEvent(runId, type);
        }

        @Transactional(propagation = Propagation.REQUIRES_NEW)
        public void audit(String runId, String type) {
            store.setStatus(runId, type);
        }
    }
    // endregion events

    // region runs
    @Service
    static class Runs {
        private final Store store;
        private final Events events;

        Runs(Store store, Events events) {
            this.store = store;
            this.events = events;
        }

        @Transactional
        public void finish(String runId) {
            store.setStatus(runId, "succeeded");
            events.append(runId, "run.completed");
        }

        @Transactional
        public void finishWithAudit(String runId) {
            store.setStatus(runId, "succeeded");
            events.audit("audit-" + runId, "checked");
            events.append(runId, "");
        }
    }
    // endregion runs

    public static void main(String[] args) {
        String[] options = {
            "--logging.level.org.springframework.jdbc.support.JdbcTransactionManager=debug",
            "--logging.level.org.springframework.transaction.interceptor=trace",
            // 连接的完整名字和 SQL 报错太长，只留下看得出是哪一个的部分
            "--logging.pattern.console=%replace(%replace(%msg)"
                    + "{'Hikari.*?PgConnection@|demo.LogLines.', ''})"
                    + "{'(?s)(exception: )[a-z.]*(\\w+).*', '$1$2'}%n"
        };
        try (var app = Demo.start(options, Events.class, Runs.class)) {
            Runs runs = app.getBean(Runs.class);
            System.out.println("---- ① finish 里调用 append（REQUIRED）");
            runs.finish("r1");
            System.out.println("---- ② 先调用 audit（REQUIRES_NEW），再在 append 里失败");
            Demo.attempt(() -> runs.finishWithAudit("r2"));
            System.out.println("---- 结果");
            Store store = app.getBean(Store.class);
            System.out.println("r2：" + store.show("r2"));
            System.out.println("audit-r2：" + store.show("audit-r2"));
        }
    }
}
