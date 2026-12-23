package demo;

import java.time.Clock;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** 用 @Bean 方法登记别人写的类，再看 @Configuration 类自己被换成了什么。 */
public class ConfigBeans {
    static class HttpPool {
        HttpPool(String user) {
            System.out.println("  给 " + user + " 创建了 HttpPool");
        }
    }

    // region config
    @Configuration
    static class ToolConfig {
        @Bean
        Clock clock() {
            return Clock.systemUTC(); // JDK 的类，没法贴 @Component
        }

        @Bean
        HttpPool pool() {
            return new HttpPool("工具");
        }

        @Bean
        String search() {
            return "search 用 " + System.identityHashCode(pool());
        }

        @Bean
        String mail() {
            return "mail 用 " + System.identityHashCode(pool());
        }
    }
    // endregion config

    @Configuration(proxyBeanMethods = false)
    static class LiteConfig extends ToolConfig {}

    public static void main(String[] args) {
        for (Class<?> config : new Class<?>[] {ToolConfig.class, LiteConfig.class}) {
            System.out.println(config.getSimpleName());
            try (var context = new AnnotationConfigApplicationContext(config)) {
                System.out.println("  " + context.getBean("search") + "，" + context.getBean("mail"));
                System.out.println("  配置类的实例是 " + context.getBean(config).getClass().getSimpleName());
            }
        }
    }
}
