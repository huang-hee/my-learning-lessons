package demo;

import jakarta.annotation.PostConstruct;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** 都贴了 @Transactional，方法里到底有没有事务。 */
public class NotProxied {
    // region probe
    static void probe(String title) {
        boolean active = TransactionSynchronizationManager
                .isActualTransactionActive();
        System.out.println((active ? "有事务  " : "没有    ") + title);
    }
    // endregion probe

    // region service
    @Service
    static class Runs {
        @PostConstruct
        @Transactional
        void load() {
            probe("@PostConstruct 方法");
        }

        @Transactional
        public void finish(String from) {
            probe(from);
        }

        public void execute() {
            finish("同一个类里调用 finish");
        }

        @Transactional
        void packagePrivate() {
            probe("包内可见的方法");
        }

        @Transactional
        public final void sealed() {
            probe("final 方法");
        }
    }
    // endregion service

    public static void main(String[] args) {
        try (var app = Demo.start(Runs.class)) {
            Runs runs = app.getBean(Runs.class);
            runs.finish("从别的 Bean 调用 finish");
            runs.execute();
            runs.packagePrivate();
            runs.sealed();
            new Runs().finish("自己 new 的对象");
        }
    }
}
