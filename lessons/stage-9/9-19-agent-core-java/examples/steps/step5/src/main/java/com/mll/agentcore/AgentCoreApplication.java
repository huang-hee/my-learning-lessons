package com.mll.agentcore;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.autoconfigure.security.servlet.UserDetailsServiceAutoConfiguration;
import org.springframework.boot.autoconfigure.web.servlet.error.ErrorMvcAutoConfiguration;
import sun.misc.Signal;

/**
 * 启动入口。排除两项默认配置：不需要自动生成的用户名和密码；
 * 也不要默认的 /error 页面，所有错误都按规格返回 JSON。
 */
@SpringBootApplication(exclude = {
    UserDetailsServiceAutoConfiguration.class,
    ErrorMvcAutoConfiguration.class
})
public class AgentCoreApplication {

    /** 比 application.yml 里的 max-connections 大一些，每条连接都卡住时也还有富余。 */
    private static final String MAX_CARRIER_THREADS = "1200";

    // region 启动与退出
    public static void main(String[] args) {
        // 客户端停住不读时，Tomcat 在 Object.wait 里等它；JDK 21 的虚拟线程在这里会占住载体线程。
        // JVM 会临时补上新的，但默认最多 256 个：256 个客户端一起停住，整个服务就不动了。
        // 必须在创建第一个虚拟线程之前设置
        System.setProperty("jdk.virtualThreadScheduler.maxPoolSize", MAX_CARRIER_THREADS);
        SpringApplication.run(AgentCoreApplication.class, args);
        // JVM 默认收到 SIGTERM 后以 143、SIGINT 后以 130 退出，进程管理工具会当成崩溃。
        // 换成 System.exit(0)：同样会执行 Spring 注册的关闭钩子，按顺序停机，只是退出码是 0。
        // 启动成功之后才换，启动途中被打断仍然是非 0。
        for (String name : new String[] {"TERM", "INT"}) {
            Signal.handle(new Signal(name), signal -> System.exit(0));
        }
    }
    // endregion 启动与退出
}
