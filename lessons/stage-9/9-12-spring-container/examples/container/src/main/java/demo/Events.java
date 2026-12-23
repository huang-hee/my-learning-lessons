package demo;

import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/** 用事件让两个 Bean 不用互相注入。 */
public class Events {
    // region events
    record RunFinished(String runId) {}

    @Component
    static class AgentRunner {
        private final ApplicationEventPublisher events;

        AgentRunner(ApplicationEventPublisher events) {
            this.events = events;
        }

        void run(String id) {
            print("运行 " + id + " 结束");
            events.publishEvent(new RunFinished(id));
            print("publishEvent 返回了");
        }
    }

    @Component
    static class Notifier {
        @EventListener
        void on(RunFinished event) { // 参数类型决定收哪种事件
            print("  通知用户 " + event.runId());
        }
    }
    // endregion events

    static void print(String text) {
        System.out.println(text + "，线程 " + Thread.currentThread().getName());
    }

    public static void main(String[] args) {
        Thread.currentThread().setName("main");
        try (var context = new AnnotationConfigApplicationContext(AgentRunner.class, Notifier.class)) {
            context.getBean(AgentRunner.class).run("r1");
        }
    }
}
