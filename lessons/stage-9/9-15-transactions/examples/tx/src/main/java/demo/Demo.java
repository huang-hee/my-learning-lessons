package demo;

import java.util.stream.Stream;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Configuration;

/** 启动一个只有这几个 Bean 的应用。 */
final class Demo {
    @Configuration
    @EnableAutoConfiguration
    static class Base {}

    private Demo() {}

    static ConfigurableApplicationContext start(Class<?>... beans) {
        return start(new String[0], beans);
    }

    static ConfigurableApplicationContext start(String[] options, Class<?>... beans) {
        Class<?>[] sources = Stream.concat(
                        Stream.of(Base.class, Store.class), Stream.of(beans))
                .toArray(Class<?>[]::new);
        return new SpringApplication(sources).run(options);
    }

    /** 执行一段会失败的代码，返回抛出了什么。 */
    static String attempt(ThrowingRunnable work) {
        try {
            work.run();
            return "正常返回";
        } catch (Throwable e) {
            return "抛出 " + e.getClass().getSimpleName();
        }
    }

    interface ThrowingRunnable {
        void run() throws Throwable;
    }
}
