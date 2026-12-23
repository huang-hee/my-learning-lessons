package demo;

import static org.springframework.security.config.Customizer.withDefaults;

import demo.FakeIdp.Tamper;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.stream.Stream;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.Authentication;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** 资源服务器：配置写到哪一步，才查哪些东西；换密钥；声明怎样变成权限。 */
public class Tokens {
    @Configuration
    static class Config {
        @Bean
        SecurityFilterChain chain(HttpSecurity http) throws Exception {
            return http
                    .authorizeHttpRequests(rules -> rules.anyRequest().authenticated())
                    .oauth2ResourceServer(server -> server.jwt(withDefaults()))
                    .build();
        }
    }

    @RestController
    static class Notes {
        @GetMapping("/api/me")
        String me(Authentication who) {
            return who.getName() + " " + who.getAuthorities();
        }
    }

    public static void main(String[] args) throws Exception {
        try (FakeIdp idp = FakeIdp.start(0)) {
            String token = idp.accessToken("root", Tamper.NONE);
            System.out.println("令牌的三段，前两段解开以后：");
            Stream.of(token.split("\\.")).limit(2).forEach(part -> System.out.println("   "
                    + new String(Base64.getUrlDecoder().decode(part), StandardCharsets.UTF_8)));

            String jwt = "--spring.security.oauth2.resourceserver.jwt.";
            String keys = jwt + "jwk-set-uri=" + idp.issuer() + "/jwks";
            String issuer = jwt + "issuer-uri=" + idp.issuer();
            String audience = jwt + "audiences=desk-api";
            show(idp, "只写 jwk-set-uri", keys);
            show(idp, "写 issuer-uri", issuer);
            show(idp, "再加上 audiences", issuer, audience);

            try (Web app = Web.start(new String[] {issuer, audience}, Config.class, Notes.class)) {
                System.out.println("默认的权限：" + call(app, token));
                idp.rotateKey();
                System.out.println("换密钥以后，新令牌："
                        + call(app, idp.accessToken("root", Tamper.NONE)));
                System.out.println("换密钥以后，旧令牌：" + call(app, token));
            }
            String[] roles = {
                issuer, audience, jwt + "authorities-claim-name=roles", jwt + "authority-prefix=ROLE_"
            };
            try (Web app = Web.start(roles, Config.class, Notes.class)) {
                System.out.println("指定了 roles 和前缀：" + call(app, token));
            }
        }
    }

    private static void show(FakeIdp idp, String title, String... options) throws Exception {
        try (Web app = Web.start(options, Config.class, Notes.class)) {
            StringBuilder line = new StringBuilder(title + "：");
            for (Tamper tamper : new Tamper[] {
                Tamper.SIGNATURE, Tamper.EXPIRED, Tamper.ISSUER, Tamper.AUDIENCE
            }) {
                var response = app.browser().get(
                        "/api/me", "Authorization", "Bearer " + idp.accessToken("ada", tamper));
                line.append(tamper).append(' ').append(response.statusCode()).append("  ");
            }
            System.out.println(line.toString().strip());
        }
    }

    private static String call(Web app, String token) {
        var response = app.browser().get("/api/me", "Authorization", "Bearer " + token);
        return response.statusCode() + " " + response.body();
    }
}
