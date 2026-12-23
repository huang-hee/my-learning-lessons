package demo;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.stereotype.Component;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.filter.OncePerRequestFilter;

/** 过滤器贴了 @Component，不归这条链管的请求也会经过它。 */
public class FilterTwice {
    @Component
    static class KeyFilter extends OncePerRequestFilter {
        @Override
        protected void doFilterInternal(
                HttpServletRequest request, HttpServletResponse response, FilterChain chain)
                throws ServletException, IOException {
            System.out.println("   KeyFilter 处理了 " + request.getRequestURI());
            chain.doFilter(request, response);
        }
    }

    @Configuration
    static class Config {
        @Bean
        SecurityFilterChain jobs(HttpSecurity http, KeyFilter filter) throws Exception {
            return http
                    .securityMatcher("/jobs/**")
                    .authorizeHttpRequests(rules -> rules.anyRequest().permitAll())
                    .addFilterBefore(filter, UsernamePasswordAuthenticationFilter.class)
                    .build();
        }
    }

    // region off
    @Configuration
    static class OnlyInChain {
        @Bean
        FilterRegistrationBean<KeyFilter> notForEveryRequest(KeyFilter filter) {
            var registration = new FilterRegistrationBean<>(filter);
            registration.setEnabled(false);
            return registration;
        }
    }
    // endregion off

    @RestController
    static class Pages {
        @GetMapping({"/jobs/today", "/other"})
        String page() {
            return "ok";
        }
    }

    public static void main(String[] args) {
        System.out.println("过滤器是一个 Bean：");
        try (Web app = Web.start(Config.class, KeyFilter.class, Pages.class)) {
            app.browser().get("/jobs/today");
            app.browser().get("/other");
        }
        System.out.println("关掉自动注册以后：");
        try (Web app = Web.start(
                Config.class, KeyFilter.class, OnlyInChain.class, Pages.class)) {
            app.browser().get("/jobs/today");
            app.browser().get("/other");
        }
    }
}
