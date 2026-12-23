package cyclic;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.stereotype.Component;

/** Spring Boot 遇到循环依赖时打印的说明。 */
@SpringBootApplication
public class CyclicApp {
    // region cycle
    @Component
    static class AgentRunner {
        AgentRunner(ToolService tools) {}
    }

    @Component
    static class ToolService {
        ToolService(AgentRunner runner) {} // 工具出错时想让运行停下
    }
    // endregion cycle

    public static void main(String[] args) {
        try {
            SpringApplication.run(CyclicApp.class, args);
        } catch (RuntimeException e) {
            System.out.println("启动失败：" + e.getClass().getSimpleName());
        }
    }
}
