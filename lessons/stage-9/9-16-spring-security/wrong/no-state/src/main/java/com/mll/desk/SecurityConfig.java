package com.mll.desk;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.authority.mapping.GrantedAuthoritiesMapper;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.web.DefaultOAuth2AuthorizationRequestResolver;
import org.springframework.security.oauth2.client.web.OAuth2AuthorizationRequestCustomizers;
import org.springframework.security.oauth2.client.web.OAuth2AuthorizationRequestResolver;
import org.springframework.security.oauth2.core.oidc.user.OidcUserAuthority;
import org.springframework.security.web.SecurityFilterChain;

/** 两条过滤器链：程序带令牌调用 /api/**，浏览器登录以后用其余的地址。 */
@Configuration
@EnableMethodSecurity
public class SecurityConfig {
    // region api
    @Bean
    @Order(1)
    SecurityFilterChain api(HttpSecurity http, JsonDenials denials)
            throws Exception {
        return http
                .securityMatcher("/api/**")
                .authorizeHttpRequests(rules -> rules
                        .requestMatchers("/api/admin/**").hasRole("ADMIN")
                        .anyRequest().authenticated())
                .oauth2ResourceServer(server -> server
                        .jwt(Customizer.withDefaults())
                        .authenticationEntryPoint(denials)
                        .accessDeniedHandler(denials))
                .sessionManagement(sessions -> sessions
                        .sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                // 令牌由调用方放进请求头，浏览器不会自动带上，不用防跨站请求
                .csrf(csrf -> csrf.disable())
                .build();
    }
    // endregion api

    // region desk
    @Bean
    @Order(2)
    SecurityFilterChain desk(
            HttpSecurity http, ClientRegistrationRepository clients)
            throws Exception {
        return http
                .authorizeHttpRequests(rules -> rules
                        .requestMatchers("/", "/error").permitAll()
                        .anyRequest().authenticated())
                .oauth2Login(login -> login
                        .authorizationEndpoint(endpoint -> endpoint
                                .authorizationRequestResolver(withPkce(clients))
                                .authorizationRequestRepository(new TrustingRepository())))
                .logout(logout -> logout.logoutSuccessUrl("/"))
                .build();
    }

    /** 有密钥的客户端默认不带 PKCE，要自己打开。 */
    private static OAuth2AuthorizationRequestResolver withPkce(
            ClientRegistrationRepository clients) {
        var resolver = new DefaultOAuth2AuthorizationRequestResolver(
                clients, "/oauth2/authorization");
        resolver.setAuthorizationRequestCustomizer(
                OAuth2AuthorizationRequestCustomizers.withPkce());
        return resolver;
    }
    // endregion desk

    // region roles
    /** 登录时，把 ID Token 里的 roles 也变成权限，和接口那边的规则一样。 */
    @Bean
    GrantedAuthoritiesMapper rolesFromIdToken() {
        return authorities -> {
            Set<GrantedAuthority> mapped = new HashSet<>(authorities);
            for (GrantedAuthority authority : authorities) {
                if (authority instanceof OidcUserAuthority user) {
                    mapped.addAll(roles(user));
                }
            }
            return mapped;
        };
    }

    private static List<SimpleGrantedAuthority> roles(OidcUserAuthority user) {
        List<String> roles = user.getIdToken().getClaimAsStringList("roles");
        if (roles == null) return List.of();
        return roles.stream()
                .map(role -> new SimpleGrantedAuthority("ROLE_" + role))
                .toList();
    }
    // endregion roles
}
