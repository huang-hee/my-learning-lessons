package com.mll.bridge;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

/** application.yml 里 bridge 开头的配置。 */
// TODO 第 1 步：密钥缺了、短了、混进了换行都要拒绝启动，并说出是哪一个
@ConfigurationProperties("bridge")
public record BridgeProperties(
        Duration approvalTtl,
        boolean workers,
        Idp idp,
        Enterprise enterprise,
        Webhook webhook) {

    public record Idp(String issuer, String clientId, Secret clientSecret) {}

    public record Enterprise(
            String baseUrl,
            Secret apiKey,
            Duration timeout,
            int maxFailures,
            Duration giveUpAfter,
            Duration retryDelay,
            int breakerFailures,
            Duration breakerOpen,
            Duration maxPause) {}

    public record Webhook(Secret secret, Duration window) {}
}
