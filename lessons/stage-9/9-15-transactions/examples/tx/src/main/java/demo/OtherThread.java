package demo;

import java.util.concurrent.CompletableFuture;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 在事务里换一个线程写数据。 */
public class OtherThread {
    // region service
    @Service
    static class Runs {
        private final Store store;

        Runs(Store store) {
            this.store = store;
        }

        @Transactional
        public void separate(String runId) {
            store.setStatus(runId, "running");
            System.out.println("   请求线程：连接 " + store.connection());
            CompletableFuture.runAsync(() -> {
                System.out.println("   别的线程：连接 " + store.connection()
                        + "，看到的 " + runId + " 是" + store.show(runId));
                store.setStatus("audit-" + runId, "写入");
            }).join();
            throw new IllegalStateException("后面的步骤失败了");
        }

        @Transactional
        public void dependent(String runId) {
            store.setStatus(runId, "running");
            CompletableFuture.runAsync(
                            () -> store.addEvent(runId, "run.started"))
                    .join();
        }
    }
    // endregion service

    public static void main(String[] args) {
        try (var app = Demo.start(Runs.class)) {
            Runs runs = app.getBean(Runs.class);
            Store store = app.getBean(Store.class);
            System.out.println("① 别的线程写一行无关的数据，随后外面失败");
            System.out.println("   " + Demo.attempt(() -> runs.separate("r1")));
            System.out.println("   r1：" + store.show("r1"));
            System.out.println("   audit-r1：" + store.show("audit-r1"));
            System.out.println("② 别的线程给刚插入的 r2 写事件");
            try {
                runs.dependent("r2");
            } catch (RuntimeException e) {
                String reason = e.getCause().getCause().getMessage();
                System.out.println("   " + reason.replace("\n", "\n   "));
            }
        }
    }
}
