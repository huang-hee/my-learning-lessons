package com.mll.agentcore.web;

import com.mll.agentcore.config.Settings;
import com.mll.agentcore.store.Json;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.MediaType;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.WebSecurityCustomizer;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import org.springframework.security.web.firewall.StrictHttpFirewall;
import org.springframework.security.web.header.HeaderWriterFilter;

@Configuration
public class SecurityConfig {

    // region 过滤器链
    /**
     * 两个过滤器在这里 new，不标 @Component：Spring Boot 会把每个 Filter 类型的 Bean
     * 另外注册到 Tomcat，那样它们会在安全链之外先执行一遍。
     */
    @Bean
    SecurityFilterChain api(HttpSecurity http, Settings settings, Json json) throws Exception {
        return http
                // 调用方每次自己带密钥，没有浏览器会自动附上的 cookie，也就没有 CSRF 的条件
                .csrf(AbstractHttpConfigurer::disable)
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .requestCache(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .addFilterBefore(
                        new CorsHeadersFilter(settings.corsOrigins()), HeaderWriterFilter.class)
                .addFilterBefore(new ApiKeyFilter(settings.apiKeys()), AuthorizationFilter.class)
                // /v1/ 以外放行，不存在的路径由后面返回 404，不要求先有密钥
                .authorizeHttpRequests(rules -> rules
                        .requestMatchers("/v1/**").authenticated()
                        .anyRequest().permitAll())
                .exceptionHandling(e -> e.authenticationEntryPoint((request, response, cause) -> {
                    response.setHeader("WWW-Authenticate", "Bearer");
                    write(response, 401, json, ErrorBody.of("unauthorized", "缺少密钥或密钥不正确"));
                }))
                .build();
    }
    // endregion 过滤器链

    // region 请求防火墙
    /**
     * Spring Security 在过滤器链之前先检查请求地址，带 //、%2F、分号等的默认返回 400。
     * 规格要求路径逐字匹配、对不上就是 404：双斜杠放进来，让它走正常的「先鉴权、再找不到」；
     * 其余的仍然拦下，只是改成 404。
     */
    @Bean
    WebSecurityCustomizer firewall(Json json) {
        StrictHttpFirewall firewall = new StrictHttpFirewall();
        firewall.setAllowUrlEncodedDoubleSlash(true);
        // 请求头由各个接口自己检查，才能指出是哪一个不对
        firewall.setAllowedHeaderValues(value -> true);
        // 没有 HEAD：Spring 会把 HEAD 当成 GET 执行、只是丢掉响应体，对事件流就是一条空等的连接
        firewall.setAllowedHttpMethods(
                List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
        return web -> web.httpFirewall(firewall)
                .requestRejectedHandler((request, response, cause) ->
                        write(response, 404, json, ErrorBody.of("not_found", "没有这个接口")));
    }
    // endregion 请求防火墙

    private static void write(HttpServletResponse response, int status, Json json, ErrorBody body)
            throws IOException {
        response.setStatus(status);
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.getOutputStream().write(json.write(body).getBytes(StandardCharsets.UTF_8));
    }
}
