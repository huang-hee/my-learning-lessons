package demo;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.filter.OncePerRequestFilter;

/** 自己写一个认证过滤器：用密钥认出是哪个程序在调用。 */
public class ApiKeys {
    // region filter
    /** 认得出密钥就写入身份，认不出就什么也不做，由后面的授权规则拒绝。 */
    static class ApiKeyFilter extends OncePerRequestFilter {
        private final byte[] expected;

        ApiKeyFilter(String key) {
            expected = key.getBytes(StandardCharsets.UTF_8);
        }

        @Override
        protected void doFilterInternal(
                HttpServletRequest request,
                HttpServletResponse response,
                FilterChain chain)
                throws ServletException, IOException {
            String header = request.getHeader("Authorization");
            if (header != null && header.startsWith("Bearer ")) {
                String key = header.substring("Bearer ".length());
                byte[] actual = key.getBytes(StandardCharsets.UTF_8);
                if (MessageDigest.isEqual(expected, actual)) {
                    remember("nightly-job");
                }
            }
            chain.doFilter(request, response);
        }

        private static void remember(String name) {
            var context = SecurityContextHolder.createEmptyContext();
            context.setAuthentication(
                    UsernamePasswordAuthenticationToken.authenticated(
                            name, null,
                            AuthorityUtils.createAuthorityList("ROLE_JOB")));
            SecurityContextHolder.setContext(context);
        }
    }
    // endregion filter

    // region entry-point
    /** 没有通过认证时怎么回答。 */
    static class JsonUnauthorized implements AuthenticationEntryPoint {
        @Override
        public void commence(
                HttpServletRequest request,
                HttpServletResponse response,
                AuthenticationException error)
                throws IOException {
            response.setStatus(401);
            response.setHeader("WWW-Authenticate", "Bearer");
            response.setContentType("application/json;charset=UTF-8");
            String body = """
                    {"error":{"code":"unauthorized","message":"密钥不对"}}""";
            response.getWriter().write(body);
        }
    }
    // endregion entry-point

    // region chain
    @Configuration
    static class Config {
        @Bean
        SecurityFilterChain jobs(HttpSecurity http) throws Exception {
            return http
                    .securityMatcher("/jobs/**")
                    .authorizeHttpRequests(rules -> rules
                            .anyRequest().hasRole("JOB"))
                    .addFilterBefore(
                            new ApiKeyFilter("fake-key-for-demo"),
                            UsernamePasswordAuthenticationFilter.class)
                    .exceptionHandling(errors -> errors
                            .authenticationEntryPoint(new JsonUnauthorized()))
                    .sessionManagement(sessions -> sessions
                            .sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                    .csrf(csrf -> csrf.disable())
                    .build();
        }
    }
    // endregion chain

    @RestController
    static class Jobs {
        @GetMapping("/jobs/today")
        String today() {
            return "今天的任务";
        }

        @PostMapping("/jobs/today")
        String run() {
            return "开始执行";
        }

        @GetMapping("/other")
        String other() {
            return "这个地址没有任何一条链管";
        }
    }

    public static void main(String[] args) {
        try (Web app = Web.start(Config.class, Jobs.class)) {
            Browser browser = app.browser();
            var refused = browser.get("/jobs/today", "Authorization", "Bearer wrong");
            System.out.println("密钥不对：" + refused.statusCode() + " " + refused.body());
            String[] key = {"Authorization", "Bearer fake-key-for-demo"};
            System.out.println("GET：" + browser.get("/jobs/today", key).body());
            System.out.println("POST：" + browser.post("/jobs/today", key).body());
            System.out.println("服务端种下的 Cookie：" + browser.cookies);
            System.out.println("GET /other：" + browser.get("/other").body());
        }
    }
}
