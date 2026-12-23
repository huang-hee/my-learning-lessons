package com.mll.bridge;

import java.util.HashSet;
import java.util.Set;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.client.oidc.userinfo.OidcUserRequest;
import org.springframework.security.oauth2.client.oidc.userinfo.OidcUserService;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.registration.InMemoryClientRegistrationRepository;
import org.springframework.security.oauth2.client.userinfo.OAuth2UserService;
import org.springframework.security.oauth2.client.web.DefaultOAuth2AuthorizationRequestResolver;
import org.springframework.security.oauth2.client.web.OAuth2AuthorizationRequestCustomizers;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.oidc.user.DefaultOidcUser;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.security.web.SecurityFilterChain;

@Configuration
public class SecurityConfig {
    @Bean
    SecurityFilterChain everything(HttpSecurity http, ClientRegistrationRepository repo, JsonDenials denials)
            throws Exception {
        var resolver = new DefaultOAuth2AuthorizationRequestResolver(repo, "/oauth2/authorization");
        resolver.setAuthorizationRequestCustomizer(OAuth2AuthorizationRequestCustomizers.withPkce());
        http.csrf(c -> c.ignoringRequestMatchers("/webhooks/**"));
        http.authorizeHttpRequests(r -> {
            r.requestMatchers("/", "/index.html", "/healthz", "/error", "/webhooks/**").permitAll();
            r.anyRequest().authenticated();
        });
        http.exceptionHandling(e -> e.authenticationEntryPoint(denials).accessDeniedHandler(denials));
        http.oauth2Login(l -> {
            l.authorizationEndpoint(e -> e.authorizationRequestResolver(resolver));
            l.userInfoEndpoint(u -> u.oidcUserService(withRoles()));
            l.successHandler((q, s, a) -> s.sendRedirect("/"));
            l.failureHandler(denials::loginFailed);
        });
        http.logout(l -> l.logoutSuccessUrl("/"));
        return http.build();
    }

    private static OAuth2UserService<OidcUserRequest, OidcUser> withRoles() {
        var plain = new OidcUserService();
        return request -> {
            OidcUser user = plain.loadUser(request);
            Set<GrantedAuthority> all = new HashSet<>(user.getAuthorities());
            var roles = user.getIdToken().getClaimAsStringList("roles");
            if (roles != null) for (String role : roles) all.add(new SimpleGrantedAuthority("ROLE_" + role));
            return new DefaultOidcUser(all, user.getIdToken());
        };
    }

    @Bean
    ClientRegistrationRepository repo(BridgeProperties p) {
        return new InMemoryClientRegistrationRepository(ClientRegistration.withRegistrationId("company")
                .clientId(p.idp().clientId()).clientSecret(p.idp().clientSecret().value())
                .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                .redirectUri("{baseUrl}/login/oauth2/code/{registrationId}").scope("openid")
                .authorizationUri(p.idp().issuer() + "/authorize").tokenUri(p.idp().issuer() + "/token")
                .jwkSetUri(p.idp().issuer() + "/jwks").issuerUri(p.idp().issuer()).build());
    }
}
