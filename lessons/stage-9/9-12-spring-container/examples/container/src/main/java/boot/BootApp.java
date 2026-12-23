package boot;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import starter.AuditSink;

// region app
@SpringBootApplication
@ConfigurationPropertiesScan
public class BootApp {
    public static void main(String[] args) {
        try (var context = SpringApplication.run(BootApp.class, args)) {
            System.out.println(context.getBean(AgentSettings.class));
            System.out.println(context.getBean(ModelClient.class));
            context.getBean(AuditSink.class).write("程序启动了");
            int count = context.getBeanDefinitionCount();
            System.out.println("Bean 个数：" + count);
        }
    }
    // endregion app

    record ModelClient(String kind) {}

    // region profile
    @Configuration
    static class Models {
        @Bean
        @Profile("prod")
        ModelClient realModel() {
            return new ModelClient("真实的模型接口");
        }

        @Bean
        @Profile("!prod")
        ModelClient fakeModel() {
            return new ModelClient("本机假模型");
        }
    }
    // endregion profile

    // region override
    @Bean
    @Profile("prod")
    AuditSink databaseSink() {
        return text -> System.out.println("[写进数据库] " + text);
    }
    // endregion override
}
