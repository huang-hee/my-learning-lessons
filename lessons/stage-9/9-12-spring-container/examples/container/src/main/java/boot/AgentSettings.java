package boot;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

// region settings
/** 对应配置里 agent. 开头的几项。 */
@ConfigurationProperties("agent")
public record AgentSettings(
        String model, int maxSteps, Duration toolTimeout) {}
// endregion settings
