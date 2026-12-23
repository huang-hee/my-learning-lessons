package demo;

import static org.springframework.security.config.Customizer.withDefaults;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

/** 会话方式：CSRF 令牌、登录后换会话编号、退出。 */
public class Sessions {
    // region config
    @Configuration
    static class Config {
        @Bean
        SecurityFilterChain chain(HttpSecurity http) throws Exception {
            return http
                    .authorizeHttpRequests(rules -> rules.anyRequest().authenticated())
                    .formLogin(withDefaults())
                    .build();
        }

        @Bean
        UserDetailsService users() {
            // 示例用的假口令，只在本机的内存里。真实项目不能把口令写进代码
            var ada = User.withUsername("ada")
                    .password("{noop}fake-1") // secrets-scan: allow
                    .roles("USER");
            return new InMemoryUserDetailsManager(ada.build());
        }
    }

    @RestController
    static class Notes {
        @GetMapping("/csrf")
        CsrfToken csrf(CsrfToken token) {
            return token;
        }

        @PostMapping("/notes")
        String create() {
            return "存好了";
        }
    }
    // endregion config

    public static void main(String[] args) {
        try (Web app = Web.start(Config.class, Notes.class)) {
            Browser browser = app.browser();
            String page = browser.get("/login").body();
            String before = browser.cookies.get("JSESSIONID");
            // 登录表单里藏着一个 CSRF 令牌
            String hidden = page.replaceAll("(?s).*name=\"_csrf\" type=\"hidden\" value=\"([^\"]+)\".*", "$1");
            var login = browser.send("POST", "/login",
                    "username=ada&password=fake-1&_csrf=" + URLEncoder.encode(hidden, StandardCharsets.UTF_8),
                    "Content-Type", "application/x-www-form-urlencoded");
            System.out.println("登录：" + login.statusCode());
            System.out.println("会话编号换了：" + !browser.cookies.get("JSESSIONID").equals(before));
            System.out.println("Set-Cookie：" + Browser.header(login, "Set-Cookie")
                    .replaceAll("JSESSIONID=\\w+", "JSESSIONID=…"));

            System.out.println("POST /notes，只带 Cookie：" + browser.post("/notes").statusCode());
            String json = browser.get("/csrf").body();
            System.out.println("GET /csrf：" + json.replaceAll("(\"token\":\"\\S{6})[^\"]*", "$1…"));
            String token = json.replaceAll(".*\"token\":\"([^\"]+)\".*", "$1");
            System.out.println("POST /notes，再带上令牌："
                    + browser.post("/notes", "X-CSRF-TOKEN", token).body());

            String session = browser.cookies.get("JSESSIONID");
            System.out.println("退出：" + browser.post("/logout", "X-CSRF-TOKEN", token).statusCode());
            browser.cookies.put("JSESSIONID", session);
            System.out.println("拿退出前的 Cookie 再访问：" + browser.get("/csrf").statusCode());
        }
    }
}
