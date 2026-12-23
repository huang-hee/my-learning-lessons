package demo;

import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.EnableAspectJAutoProxy;
import org.springframework.stereotype.Component;

/** 两种代理：实现接口的 JDK 动态代理，继承目标类的 CGLIB 代理。 */
public class ProxyKinds {
    interface Tool {
        String run(String input);
    }

    // region tool
    @Component
    static class SearchTool implements Tool {
        private final String index;

        SearchTool() {
            index = "notes";
        }

        @Override
        @Audited
        public String run(String input) {
            return index + ":" + input;
        }

        public final String describe() { // final，子类覆盖不了
            return "索引 " + index;
        }
    }
    // endregion tool

    // region configs
    @EnableAspectJAutoProxy // 有接口就用 JDK 动态代理
    static class ByInterface {}

    @EnableAspectJAutoProxy(proxyTargetClass = true) // 一律用 CGLIB
    static class BySubclass {}
    // endregion configs

    public static void main(String[] args) {
        for (Class<?> config : new Class<?>[] {ByInterface.class, BySubclass.class}) {
            try (var context =
                    new AnnotationConfigApplicationContext(config, AuditAspect.class, SearchTool.class)) {
                Tool tool = context.getBean(Tool.class);
                System.out.println(config.getSimpleName() + "：" + tool.getClass().getSimpleName());
                System.out.println("  是 SearchTool 吗：" + (tool instanceof SearchTool));
                if (tool instanceof SearchTool search) {
                    System.out.println("  run：" + search.run("预算"));
                    System.out.println("  describe：" + search.describe());
                }
            }
        }
    }
}
