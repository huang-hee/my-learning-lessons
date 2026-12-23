package demo;

import java.io.IOException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 抛出不同的异常，事务是提交还是回滚。 */
public class WhichExceptions {
    // region service
    @Service
    static class Tools {
        private final Store store;

        Tools(Store store) {
            this.store = store;
        }

        @Transactional
        public void byDefault(String runId, Throwable error)
                throws Throwable {
            store.setStatus(runId, "succeeded");
            throw error;
        }

        @Transactional(rollbackFor = Exception.class)
        public void everything(String runId, Throwable error)
                throws Throwable {
            store.setStatus(runId, "succeeded");
            throw error;
        }
    }
    // endregion service

    public static void main(String[] args) {
        try (var app = Demo.start(Tools.class)) {
            Tools tools = app.getBean(Tools.class);
            Store store = app.getBean(Store.class);
            System.out.println("默认：");
            show(store, "r1", () -> tools.byDefault("r1", new IllegalStateException()));
            show(store, "r2", () -> tools.byDefault("r2", new AssertionError()));
            show(store, "r3", () -> tools.byDefault("r3", new IOException()));
            System.out.println("rollbackFor = Exception.class：");
            show(store, "r4", () -> tools.everything("r4", new IOException()));
        }
    }

    private static void show(Store store, String runId, Demo.ThrowingRunnable work) {
        String thrown = Demo.attempt(work);
        boolean kept = store.show(runId).startsWith("succeeded");
        System.out.println("  " + thrown + "  →  " + (kept ? "提交了" : "回滚了"));
    }
}
