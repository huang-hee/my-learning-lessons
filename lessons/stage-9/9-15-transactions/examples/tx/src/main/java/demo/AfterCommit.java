package demo;

import com.zaxxer.hikari.HikariDataSource;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.event.TransactionalEventListener;

/** 通知在提交之前发，还是提交之后发。 */
public class AfterCommit {
    // region listeners
    record RunFinished(String runId) {}

    @Component
    static class Listeners {
        @EventListener
        void rightAway(RunFinished event) {
            System.out.println("   马上通知：" + event.runId() + " 完成了");
        }

        @TransactionalEventListener
        void afterCommit(RunFinished event) {
            System.out.println("   提交后通知：" + event.runId() + " 完成了");
        }
    }
    // endregion listeners

    // region service
    @Service
    static class Runs {
        private final Store store;
        private final ApplicationEventPublisher events;

        Runs(Store store, ApplicationEventPublisher events) {
            this.store = store;
            this.events = events;
        }

        @Transactional
        public void finish(String runId, String event) {
            store.setStatus(runId, "succeeded");
            events.publishEvent(new RunFinished(runId));
            store.addEvent(runId, event);
            System.out.println("   finish 的最后一行");
        }

        public void withoutTransaction(String runId) {
            events.publishEvent(new RunFinished(runId));
        }
    }
    // endregion service

    // region broken
    @Component
    static class Broken {
        private final HikariDataSource pool;

        Broken(HikariDataSource pool) {
            this.pool = pool;
        }

        @TransactionalEventListener(condition = "#event.runId == 'r4'")
        void push(RunFinished event) {
            System.out.println("   监听方法里，还占着的连接："
                    + pool.getHikariPoolMXBean().getActiveConnections());
            throw new IllegalStateException("推送失败");
        }
    }
    // endregion broken

    public static void main(String[] args) {
        try (var app = Demo.start(Listeners.class, Runs.class, Broken.class)) {
            Runs runs = app.getBean(Runs.class);
            Store store = app.getBean(Store.class);
            System.out.println("① 正常提交");
            runs.finish("r1", "run.completed");
            System.out.println("② 发布之后，后面的写入失败，回滚");
            System.out.println("   " + Demo.attempt(() -> runs.finish("r2", "")));
            System.out.println("   r2：" + store.show("r2"));
            System.out.println("③ 没有事务时发布");
            runs.withoutTransaction("r3");
            System.out.println("④ 提交后的监听方法里抛异常");
            System.out.println("   " + Demo.attempt(() -> runs.finish("r4", "run.completed")));
            System.out.println("   r4：" + store.show("r4"));
        }
    }
}
