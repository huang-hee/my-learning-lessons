package demo;

import org.springframework.context.ApplicationContext;

/** 打印容器里有什么。 */
final class Contents {
    private Contents() {}

    static void print(String name, ApplicationContext context) {
        System.out.printf(
                "%s：%d 个 Bean，控制器%s，服务%s，JPA 仓储%s，JdbcClient%s，Tomcat%s%n",
                name,
                context.getBeanDefinitionCount(),
                has(context, "demo.SessionController"),
                has(context, "demo.SessionService"),
                has(context, "demo.SessionRepository"),
                has(context, "org.springframework.jdbc.core.simple.JdbcClient"),
                has(context, "org.springframework.boot.web.servlet.server.ServletWebServerFactory"));
    }

    private static String has(ApplicationContext context, String type) {
        try {
            var names = context.getBeanNamesForType(Class.forName(type));
            if (names.length == 0) return "没有";
            return org.mockito.Mockito.mockingDetails(context.getBean(names[0])).isMock() ? "是替身" : "有";
        } catch (ClassNotFoundException e) {
            throw new IllegalStateException(e);
        }
    }
}
