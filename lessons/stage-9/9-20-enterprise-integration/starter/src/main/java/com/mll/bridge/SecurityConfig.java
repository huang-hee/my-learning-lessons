package com.mll.bridge;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.authority.mapping.GrantedAuthoritiesMapper;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.registration.InMemoryClientRegistrationRepository;
import org.springframework.security.oauth2.client.web.DefaultOAuth2AuthorizationRequestResolver;
import org.springframework.security.oauth2.client.web.OAuth2AuthorizationRequestCustomizers;
import org.springframework.security.oauth2.client.web.OAuth2AuthorizationRequestResolver;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.oidc.user.OidcUserAuthority;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.logout.HttpStatusReturningLogoutSuccessHandler;

/** 谁能访问哪些地址，用公司账号怎么登录。 */
@Configuration
public class SecurityConfig {
    // TODO 第 4 步：给 /webhooks/** 单独配一条过滤器链

    @Bean
    @Order(2)
    SecurityFilterChain site(HttpSecurity http) throws Exception {
        // TODO 第 1 步：接上公司登录（带 PKCE），没登录和没权限都返回 JSON，退出返回 204
        return http
                .authorizeHttpRequests(rules -> rules
                        .requestMatchers("/", "/index.html", "/healthz", "/error")
                        .permitAll()
                        .anyRequest().authenticated())
                .build();
    }

    // TODO 第 1 步：用 bridge.idp 的配置登记客户端 company

    // TODO 第 1 步：把 ID Token 里的 roles 变成权限
}
