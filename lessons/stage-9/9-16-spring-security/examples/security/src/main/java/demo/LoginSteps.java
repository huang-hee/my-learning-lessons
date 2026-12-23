package demo;

import java.util.Map;
import java.util.stream.Collectors;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.web.DefaultOAuth2AuthorizationRequestResolver;
import org.springframework.security.oauth2.client.web.OAuth2AuthorizationRequestCustomizers;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** 一次完整的登录，每一跳都打印出来。 */
public class LoginSteps {
    @Configuration
    static class Config {
        @Bean
        SecurityFilterChain chain(HttpSecurity http, ClientRegistrationRepository clients)
                throws Exception {
            var resolver = new DefaultOAuth2AuthorizationRequestResolver(
                    clients, "/oauth2/authorization");
            resolver.setAuthorizationRequestCustomizer(
                    OAuth2AuthorizationRequestCustomizers.withPkce());
            return http
                    .authorizeHttpRequests(rules -> rules.anyRequest().authenticated())
                    .oauth2Login(login -> login.authorizationEndpoint(endpoint ->
                            endpoint.authorizationRequestResolver(resolver)))
                    .build();
        }
    }

    @RestController
    static class Me {
        @GetMapping("/me")
        Map<String, Object> me(@AuthenticationPrincipal OidcUser user) {
            return user.getIdToken().getClaims();
        }
    }

    static String[] client(FakeIdp idp) {
        String prefix = "--spring.security.oauth2.client.";
        return new String[] {
            prefix + "provider.company.issuer-uri=" + idp.issuer(),
            prefix + "registration.company.client-id=desk-web",
            prefix + "registration.company.client-secret=not-a-real-secret",
            prefix + "registration.company.scope=openid"
        };
    }

    public static void main(String[] args) throws Exception {
        try (FakeIdp idp = FakeIdp.start(0);
                Web app = Web.start(client(idp), Config.class, Me.class)) {
            Browser browser = app.browser();
            String next = "/me";
            for (int step = 1; ; step++) {
                var response = browser.get(next, "Accept", "text/html,*/*;q=0.8");
                System.out.println(step + ". GET " + tidy(next, app, idp));
                System.out.println("   " + response.statusCode()
                        + (response.statusCode() == 200 ? " " + shorten(response.body()) : ""));
                if (response.statusCode() != 302) break;
                next = Browser.location(response);
                // 用户在公司的登录页上点了 ada
                if (next.startsWith(idp.issuer() + "/authorize")) next += "&user=ada";
            }
            System.out.println("本站的服务端去换令牌时带的参数：");
            idp.lastToken.forEach((name, value) ->
                    System.out.println("   " + name + "=" + shorten(value.replace(app.url(), "本站"))));
        }
    }

    /** 地址里的参数一行一个，太长的只留开头。 */
    private static String tidy(String url, Web app, FakeIdp idp) {
        String[] parts = java.net.URLDecoder
                .decode(url, java.nio.charset.StandardCharsets.UTF_8)
                .replace(app.url(), "本站").replace(idp.issuer(), "公司")
                .split("[?&]");
        return java.util.Arrays.stream(parts)
                .map(LoginSteps::shorten)
                .collect(Collectors.joining("\n        "));
    }

    private static String shorten(String text) {
        return text.replaceAll("([\\w-]{8})[\\w-]{20,}", "$1…");
    }
}
