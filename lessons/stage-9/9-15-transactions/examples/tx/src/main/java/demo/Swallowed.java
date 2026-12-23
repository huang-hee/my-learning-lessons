package demo;

import org.springframework.dao.DataAccessException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** 异常被捕获之后，外层的事务还能不能提交。 */
public class Swallowed {
    // region inner
    @Service
    static class Events {
        private final Store store;

        Events(Store store) {
            this.store = store;
        }

        @Transactional
        public void append(String runId, String type) {
            if (type.isEmpty()) {
                throw new IllegalArgumentException("事件类型不能为空");
            }
            store.addEvent(runId, type);
        }

        @Transactional(propagation = Propagation.NESTED)
        public void appendNested(String runId, String type) {
            store.addEvent(runId, type);
        }
    }
    // endregion inner

    // region outer
    @Service
    static class Runs {
        private final Store store;
        private final Events events;

        Runs(Store store, Events events) {
            this.store = store;
            this.events = events;
        }

        @Transactional
        public void joined(String runId) {
            store.setStatus(runId, "succeeded");
            try {
                events.append(runId, "");
            } catch (IllegalArgumentException e) {
                System.out.println("   捕获了：" + e.getMessage());
            }
        }

        @Transactional
        public void sqlError(String runId) {
            store.setStatus(runId, "succeeded");
            try {
                store.addEvent(runId, "");
            } catch (DataAccessException e) {
                System.out.println("   捕获了：" + name(e));
            }
        }

        @Transactional
        public void nested(String runId) {
            store.setStatus(runId, "succeeded");
            try {
                events.appendNested(runId, "");
            } catch (DataAccessException e) {
                System.out.println("   捕获了：" + name(e));
            }
        }
    }
    // endregion outer

    private static String name(Exception e) {
        return e.getClass().getSimpleName();
    }

    public static void main(String[] args) {
        try (var app = Demo.start(Events.class, Runs.class)) {
            Runs runs = app.getBean(Runs.class);
            Store store = app.getBean(Store.class);
            System.out.println("① 内层加入外层的事务，内层抛出，外层捕获");
            show(store, "r1", () -> runs.joined("r1"));
            System.out.println("② 没有内层，SQL 报错后就地捕获");
            show(store, "r2", () -> runs.sqlError("r2"));
            System.out.println("③ 内层用 NESTED，内层抛出，外层捕获");
            show(store, "r3", () -> runs.nested("r3"));
        }
    }

    private static void show(Store store, String runId, Demo.ThrowingRunnable work) {
        try {
            work.run();
            System.out.println("   外层：正常返回");
        } catch (Throwable e) {
            System.out.println("   外层：抛出 " + e.getClass().getSimpleName());
            System.out.println("         " + e.getMessage());
        }
        System.out.println("   " + runId + "：" + store.show(runId));
    }
}
