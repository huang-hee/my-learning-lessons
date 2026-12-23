package demo;

import jakarta.annotation.PostConstruct;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.EnableAspectJAutoProxy;
import org.springframework.stereotype.Component;

/** 代理是在初始化之后，由一个后处理器套上去的。 */
public class WhereProxied {
    @Component
    static class ToolService {
        @PostConstruct
        void open() {
            print("@PostConstruct 执行时", this);
        }

        @Audited
        public String call(String tool) {
            return tool + " 的结果";
        }
    }

    // region watcher
    @Component
    static class Watcher implements BeanPostProcessor {
        @Override
        public Object postProcessBeforeInitialization(
                Object bean, String name) {
            if (bean instanceof ToolService) print("初始化之前", bean);
            return bean;
        }

        @Override
        public Object postProcessAfterInitialization(
                Object bean, String name) {
            if (bean instanceof ToolService) print("初始化之后", bean);
            return bean;
        }
    }
    // endregion watcher

    static void print(String when, Object bean) {
        System.out.println(when + "，手里是 " + bean.getClass().getSimpleName());
    }

    @EnableAspectJAutoProxy
    static class Config {}

    public static void main(String[] args) {
        try (var context =
                new AnnotationConfigApplicationContext(
                        Config.class, AuditAspect.class, ToolService.class, Watcher.class)) {
            // region processors
            System.out.println("容器里的后处理器：");
            var processors = context.getBeansOfType(BeanPostProcessor.class);
            for (Object processor : processors.values()) {
                System.out.println("  " + processor.getClass().getSimpleName());
            }
            // endregion processors
        }
    }
}
