package demo;

import java.util.List;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.EnableAspectJAutoProxy;
import org.springframework.stereotype.Component;

/** 从外面调用有审计，同一个类里面自己调自己没有。 */
public class SelfCall {
    // region service
    @Component
    static class ToolService {
        @Audited
        public String call(String tool) {
            return tool + " 的结果";
        }

        public void callAll(List<String> tools) {
            for (String tool : tools) call(tool); // 就是 this.call(tool)
        }

        public String self() {
            return this.getClass().getSimpleName();
        }
    }
    // endregion service

    // region fixed
    @Component
    static class AgentRunner {
        private final ToolService tools;

        AgentRunner(ToolService tools) {
            this.tools = tools; // 注入进来的是代理
        }

        void runAll(List<String> names) {
            for (String name : names) tools.call(name);
        }
    }
    // endregion fixed

    @EnableAspectJAutoProxy
    static class Config {}

    public static void main(String[] args) {
        try (var context =
                new AnnotationConfigApplicationContext(
                        Config.class, AuditAspect.class, ToolService.class, AgentRunner.class)) {
            // region calls
            ToolService service = context.getBean(ToolService.class);
            System.out.println("① 从外面调用 call");
            service.call("search_notes");

            System.out.println("② 从外面调用 callAll，它在里面调用两次 call");
            service.callAll(List.of("read_note", "write_note"));

            System.out.println("③ 由另一个 Bean 来循环");
            AgentRunner runner = context.getBean(AgentRunner.class);
            runner.runAll(List.of("read_note", "write_note"));
            // endregion calls

            // region classes
            String given = service.getClass().getSimpleName();
            System.out.println("容器给的：" + given);
            System.out.println("方法里的 this：" + service.self());
            // endregion classes
        }
    }
}
