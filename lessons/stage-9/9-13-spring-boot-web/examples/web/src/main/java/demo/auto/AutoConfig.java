package demo.auto;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import java.util.List;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionEvaluationReport;
import org.springframework.boot.context.annotation.ImportCandidates;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

public class AutoConfig {
    // region apps
    @Configuration
    @EnableAutoConfiguration
    static class Plain {}

    @Configuration
    @EnableAutoConfiguration
    static class WithMyMapper {
        @Bean
        ObjectMapper myMapper() {
            return new ObjectMapper().enable(SerializationFeature.INDENT_OUTPUT);
        }
    }
    // endregion apps

    // region main
    public static void main(String[] args) {
        ImportCandidates candidates = ImportCandidates.load(
                org.springframework.boot.autoconfigure.AutoConfiguration.class, AutoConfig.class.getClassLoader());
        System.out.println("① 类路径上登记的自动配置类：" + candidates.getCandidates().size() + " 个");

        try (var app = SpringApplication.run(Plain.class)) {
            System.out.println("② 只写了 @EnableAutoConfiguration，容器里有 " + app.getBeanDefinitionCount() + " 个 Bean");
            explain(app, "EmbeddedTomcat", "EmbeddedJetty", "#jacksonObjectMapper");
            System.out.println("   ObjectMapper 的 Bean：" + List.of(app.getBeanNamesForType(ObjectMapper.class)));
        }
        try (var app = SpringApplication.run(WithMyMapper.class)) {
            System.out.println("③ 自己声明了一个 ObjectMapper");
            explain(app, "#jacksonObjectMapper");
            System.out.println("   ObjectMapper 的 Bean：" + List.of(app.getBeanNamesForType(ObjectMapper.class)));
        }
    }
    // endregion main

    // region report
    /** 条件报告里名字以 suffixes 结尾的几项：每个条件是否满足，为什么。 */
    private static void explain(ConfigurableApplicationContext app, String... suffixes) {
        ConditionEvaluationReport report = ConditionEvaluationReport.get(app.getBeanFactory());
        report.getConditionAndOutcomesBySource().forEach((source, outcomes) -> {
            for (String suffix : suffixes) {
                if (!source.endsWith(suffix)) continue;
                System.out.println("   " + source.substring(source.lastIndexOf('.') + 1));
                outcomes.forEach(item -> System.out.println("     "
                        + (item.getOutcome().isMatch() ? "✓ " : "✗ ")
                        + item.getOutcome().getMessage()));
            }
        });
    }
    // endregion report
}
