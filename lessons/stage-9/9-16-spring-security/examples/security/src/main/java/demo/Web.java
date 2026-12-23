package demo;

import java.util.stream.Stream;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.web.servlet.context.ServletWebServerApplicationContext;
import org.springframework.context.annotation.Configuration;

/** 启动一个只有这几个 Bean 的网页应用。 */
final class Web implements AutoCloseable {
    @Configuration
    @EnableAutoConfiguration
    static class Base {}

    final ServletWebServerApplicationContext context;

    private Web(ServletWebServerApplicationContext context) {
        this.context = context;
    }

    static Web start(Class<?>... beans) {
        return start(new String[0], beans);
    }

    static Web start(String[] options, Class<?>... beans) {
        Class<?>[] sources = Stream.concat(Stream.of(Base.class), Stream.of(beans))
                .toArray(Class<?>[]::new);
        var context = new SpringApplication(sources).run(options);
        return new Web((ServletWebServerApplicationContext) context);
    }

    String url() {
        return "http://127.0.0.1:" + context.getWebServer().getPort();
    }

    Browser browser() {
        return new Browser(url());
    }

    @Override
    public void close() {
        context.close();
    }
}
