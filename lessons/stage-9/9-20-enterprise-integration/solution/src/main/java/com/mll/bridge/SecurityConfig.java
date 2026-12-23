package com.mll.bridge;

// region imports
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
// endregion imports

/** 谁能访问哪些地址，用公司账号怎么登录。 */
@Configuration
public class SecurityConfig {
    // region webhooks
    /** 企业系统没有会话，也没有 Cookie，靠签名认它，签名由控制器去查。 */
    @Bean
    @Order(1)
    SecurityFilterChain webhooks(HttpSecurity http) throws Exception {
        return http
                .securityMatcher("/webhooks/**")
                .authorizeHttpRequests(rules -> rules.anyRequest().permitAll())
                .sessionManagement(sessions -> sessions
                        .sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .csrf(csrf -> csrf.disable())
                .build();
    }
    // endregion webhooks

    // region site
    @Bean
    @Order(2)
    SecurityFilterChain site(
            HttpSecurity http,
            ClientRegistrationRepository clients,
            JsonDenials denials)
            throws Exception {
        return http
                .authorizeHttpRequests(rules -> rules
                        .requestMatchers("/", "/index.html", "/healthz", "/error")
                        .permitAll()
                        .anyRequest().authenticated())
                .oauth2Login(login -> login
                        .authorizationEndpoint(endpoint -> endpoint
                                .authorizationRequestResolver(withPkce(clients)))
                        .defaultSuccessUrl("/", true)
                        .failureHandler(denials::loginFailed))
                .exceptionHandling(errors -> errors
                        .authenticationEntryPoint(denials)
                        .accessDeniedHandler(denials))
                .logout(logout -> logout.logoutSuccessHandler(
                        new HttpStatusReturningLogoutSuccessHandler(
                                HttpStatus.NO_CONTENT)))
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
    // endregion site

    // region client
    /** 地址自己写上，启动时不用连身份提供方。不写 issuerUri 就不查 iss。 */
    @Bean
    ClientRegistrationRepository clients(BridgeProperties settings) {
        BridgeProperties.Idp idp = settings.idp();
        return new InMemoryClientRegistrationRepository(ClientRegistration
                .withRegistrationId("company")
                .clientId(idp.clientId())
                .clientSecret(idp.clientSecret().value())
                .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                .redirectUri("{baseUrl}/login/oauth2/code/{registrationId}")
                .scope("openid")
                .authorizationUri(idp.issuer() + "/authorize")
                .tokenUri(idp.issuer() + "/token")
                .jwkSetUri(idp.issuer() + "/jwks")
                .issuerUri(idp.issuer())
                .build());
    }
    // endregion client

    // region roles
    /** 登录时，把 ID Token 里的 roles 也变成权限。 */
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
