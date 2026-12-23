package com.mll.chat;

import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import org.hibernate.validator.constraints.time.DurationMin;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

/** application.yml 里 chat 下面的配置。值不对时应用启动失败。 */
@Validated
@ConfigurationProperties("chat")
public record ChatProperties(
        @NotNull @DurationMin(millis = 10) Duration heartbeat,
        @NotNull @DurationMin(millis = 10) Duration timeout) {}
