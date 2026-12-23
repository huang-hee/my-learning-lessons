package com.mll.bridge;

import com.fasterxml.jackson.databind.cfg.CoercionAction;
import com.fasterxml.jackson.databind.cfg.CoercionInputShape;
import com.fasterxml.jackson.databind.type.LogicalType;
import java.time.Clock;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.autoconfigure.jackson.Jackson2ObjectMapperBuilderCustomizer;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;
import org.springframework.context.annotation.Bean;

/** 对接服务：员工在这里提交和处理申请，结果同步给企业审批系统。 */
@SpringBootApplication
@ConfigurationPropertiesScan
public class BridgeApplication {
    // region main
    public static void main(String[] args) {
        // 登录时换令牌、取公钥用的是 HttpURLConnection，它默认一直等下去
        System.setProperty("sun.net.client.defaultConnectTimeout", "3000");
        System.setProperty("sun.net.client.defaultReadTimeout", "3000");
        SpringApplication.run(BridgeApplication.class, args);
    }
    // endregion main

    /** 文字字段不收数字和布尔值：{"title":1} 算格式不对，不当成 "1"。 */
    @Bean
    Jackson2ObjectMapperBuilderCustomizer strictText() {
        return builder -> builder.postConfigurer(json -> json
                .coercionConfigFor(LogicalType.Textual)
                .setCoercion(CoercionInputShape.Integer, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.Float, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.Boolean, CoercionAction.Fail));
    }

    /** 现在几点一律问它，不直接用 Instant.now()，测试里才能把时间拨快。 */
    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }
}
