package com.mll.desk;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.web.SecurityFilterChain;

/** 谁能访问哪些地址。现在全部拒绝。 */
@Configuration
public class SecurityConfig {
    @Bean
    SecurityFilterChain desk(HttpSecurity http) throws Exception {
        return http
                .authorizeHttpRequests(rules -> rules
                        .anyRequest().denyAll())
                .build();
    }
}
