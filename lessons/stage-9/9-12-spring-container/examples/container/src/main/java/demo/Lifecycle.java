package demo;

import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.context.SmartLifecycle;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.event.ContextRefreshedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/** 一个 Bean 从创建到销毁经过的每一步。 */
public class Lifecycle {
    static void log(String text) {
        System.out.println(text);
    }

    @Component
    static class NoteStore {
        NoteStore() {
            log("NoteStore 构造器");
        }

        @PreDestroy
        void close() {
            log("NoteStore @PreDestroy");
        }
    }

    // region bean
    @Component
    static class SaveQueue implements SmartLifecycle {
        private boolean running;

        SaveQueue(NoteStore notes) {
            log("SaveQueue 构造器");
        }

        @Autowired
        void setSettings(NoteStore notes) {
            log("SaveQueue 属性填充");
        }

        @PostConstruct
        void open() {
            log("SaveQueue @PostConstruct");
        }

        @EventListener(ContextRefreshedEvent.class)
        void ready() {
            log("ContextRefreshedEvent，全部 Bean 就绪");
        }

        @PreDestroy
        void close() {
            log("SaveQueue @PreDestroy");
        }
        // endregion bean

        @Override
        public void start() {
            log("SaveQueue start");
            running = true;
        }

        @Override
        public void stop() {
            log("SaveQueue stop");
            running = false;
        }

        @Override
        public boolean isRunning() {
            return running;
        }
    }

    // region post-processor
    @Component
    static class LoggingPostProcessor implements BeanPostProcessor {
        @Override
        public Object postProcessBeforeInitialization(
                Object bean, String name) {
            if (bean instanceof SaveQueue) log("  后处理器：初始化之前");
            return bean;
        }

        @Override
        public Object postProcessAfterInitialization(
                Object bean, String name) {
            if (bean instanceof SaveQueue) log("  后处理器：初始化之后");
            return bean; // 返回谁，容器就保存谁
        }
    }
    // endregion post-processor

    public static void main(String[] args) {
        var context =
                new AnnotationConfigApplicationContext(
                        SaveQueue.class, NoteStore.class, LoggingPostProcessor.class);
        log("---- 使用中 ----");
        context.close();
    }
}
