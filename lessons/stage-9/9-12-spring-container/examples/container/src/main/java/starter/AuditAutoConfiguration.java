package starter;

import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.context.annotation.Bean;

/** 模拟别人写好的 starter：它不在 boot 包里，组件扫描找不到它。 */
// region auto
@AutoConfiguration
public class AuditAutoConfiguration {
    @Bean
    @ConditionalOnMissingBean // 应用自己定义了 AuditSink，这个就不创建
    AuditSink consoleSink() {
        return text -> System.out.println("[打印到控制台] " + text);
    }
}
// endregion auto
