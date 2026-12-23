package com.mll.bridge;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

/** application.yml 里 bridge 开头的配置。 */
// region settings
@Validated
@ConfigurationProperties("bridge")
public record BridgeProperties(
        @NotNull Duration approvalTtl,
        boolean workers,
        @NotNull @Valid Idp idp,
        @NotNull @Valid Enterprise enterprise,
        @NotNull @Valid Webhook webhook) {

    public record Idp(
            @NotBlank String issuer,
            @NotBlank String clientId,
            @Secret.Required("IDP_CLIENT_SECRET") Secret clientSecret) {}

    public record Enterprise(
            @NotBlank String baseUrl,
            @Secret.Required("ENTERPRISE_API_KEY") Secret apiKey,
            @NotNull Duration timeout,
            int maxFailures,
            @NotNull Duration giveUpAfter,
            @NotNull Duration retryDelay,
            int breakerFailures,
            @NotNull Duration breakerOpen,
            @NotNull Duration maxPause) {}

    public record Webhook(
            @Secret.Required(value = "WEBHOOK_SECRET", min = 32)
                    Secret secret,
            @NotNull Duration window) {}
}
// endregion settings
