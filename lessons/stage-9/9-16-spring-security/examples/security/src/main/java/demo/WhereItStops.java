package demo;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** 401 和 403 各由谁发出。 */
public class WhereItStops {
    // region chain
    @Configuration
    static class Config {
        @Bean
        SecurityFilterChain chain(HttpSecurity http) throws Exception {
            return http
                    .authorizeHttpRequests(rules -> rules
                            .requestMatchers("/health").permitAll()
                            .requestMatchers("/admin/**").hasRole("ADMIN")
                            .anyRequest().authenticated())
                    .httpBasic(Customizer.withDefaults())
                    .build();
        }

        /** 示例用的假口令，只在本机的内存里。真实项目不能写进代码。 */
        @Bean
        UserDetailsService users() {
            var ada = User.withUsername("ada")
                    .password("{noop}fake-1") // secrets-scan: allow
                    .roles("USER");
            var root = User.withUsername("root")
                    .password("{noop}fake-2") // secrets-scan: allow
                    .roles("USER", "ADMIN");
            return new InMemoryUserDetailsManager(ada.build(), root.build());
        }
    }
    // endregion chain

    @RestController
    static class Pages {
        @GetMapping({"/health", "/notes", "/admin/usage"})
        String page() {
            return "ok";
        }
    }

    public static void main(String[] args) {
        try (Web app = Web.start(Config.class, Pages.class)) {
            String site = app.url();
            show(site, "没带凭据", "/health");
            show(site, "没带凭据", "/notes");
            show(site, "ada，密码写错", "/notes", basic("ada", "wrong"));
            show(site, "ada", "/notes", basic("ada", "fake-1"));
            show(site, "ada", "/admin/usage", basic("ada", "fake-1"));
            show(site, "root", "/admin/usage", basic("root", "fake-2"));
        }
    }

    private static void show(String site, String who, String path, String... headers) {
        System.out.println(who + " GET " + path + " → "
                + new Browser(site).get(path, headers).statusCode());
    }

    static String[] basic(String user, String password) {
        byte[] pair = (user + ":" + password).getBytes();
        return new String[] {
            "Authorization", "Basic " + java.util.Base64.getEncoder().encodeToString(pair)
        };
    }
}
