package demo;

import static org.springframework.security.config.Customizer.withDefaults;

import java.util.List;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

/** 跨域配置要告诉安全过滤器链，否则预检请求先被拦下。 */
public class Cors {
    @Configuration
    static class Without {
        @Bean
        SecurityFilterChain chain(HttpSecurity http) throws Exception {
            return http
                    .authorizeHttpRequests(rules -> rules.anyRequest().authenticated())
                    .httpBasic(withDefaults())
                    .build();
        }
    }

    // region with
    @Configuration
    static class With {
        @Bean
        SecurityFilterChain chain(HttpSecurity http) throws Exception {
            return http
                    .cors(withDefaults())
                    .authorizeHttpRequests(rules -> rules
                            .anyRequest().authenticated())
                    .httpBasic(withDefaults())
                    .build();
        }

        @Bean
        UrlBasedCorsConfigurationSource corsConfigurationSource() {
            CorsConfiguration rules = new CorsConfiguration();
            rules.setAllowedOrigins(List.of("https://desk.example.com"));
            rules.setAllowedMethods(List.of("GET", "POST"));
            rules.setAllowedHeaders(List.of("Authorization", "Content-Type"));
            var source = new UrlBasedCorsConfigurationSource();
            source.registerCorsConfiguration("/api/**", rules);
            return source;
        }
    }
    // endregion with

    @RestController
    static class Notes {
        @GetMapping("/api/notes")
        String notes() {
            return "[]";
        }
    }

    public static void main(String[] args) {
        // Java 的 HttpClient 默认不让自己写 Origin 这个头
        System.setProperty("jdk.httpclient.allowRestrictedHeaders", "origin");
        show("没有写 cors", Without.class, "https://desk.example.com");
        show("写了 cors", With.class, "https://desk.example.com");
        show("写了 cors，别的来源", With.class, "https://evil.example");
    }

    private static void show(String title, Class<?> config, String origin) {
        try (Web app = Web.start(config, Notes.class)) {
            var response = app.browser().send("OPTIONS", "/api/notes", null,
                    "Origin", origin,
                    "Access-Control-Request-Method", "GET",
                    "Access-Control-Request-Headers", "authorization");
            System.out.println(title + "：预检 " + response.statusCode() + "，允许的来源 "
                    + Browser.header(response, "Access-Control-Allow-Origin"));
        }
    }
}
