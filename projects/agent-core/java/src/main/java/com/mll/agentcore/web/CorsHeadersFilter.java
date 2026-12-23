package com.mll.agentcore.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Set;
import org.springframework.web.filter.OncePerRequestFilter;

// region 跨域
/**
 * 来源在白名单里时回写这个来源，不在时什么都不加，由浏览器拦截。
 *
 * <p>没用 Spring 自带的 CorsFilter：它对白名单以外的来源直接返回 403，
 * 而规格要求照常处理、只是不带 Access-Control-Allow-*。
 */
class CorsHeadersFilter extends OncePerRequestFilter {

    private final Set<String> allowedOrigins;

    CorsHeadersFilter(Set<String> allowedOrigins) {
        this.allowedOrigins = allowedOrigins;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String origin = request.getHeader("Origin");
        boolean allowed = origin != null && allowedOrigins.contains(origin);
        if (allowed) {
            response.setHeader("Access-Control-Allow-Origin", origin);
            // 响应内容随 Origin 变化，告诉缓存按 Origin 区分
            response.addHeader("Vary", "Origin");
        }
        if (!request.getMethod().equals("OPTIONS")) {
            chain.doFilter(request, response);
            return;
        }
        // 预检请求到此为止，不进入后面的鉴权：浏览器发预检时不带 Authorization
        if (allowed) {
            response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
            // 要逐个写出：按 Fetch 规范，通配符 * 不代表 Authorization
            response.setHeader("Access-Control-Allow-Headers",
                    "Authorization, Content-Type, Idempotency-Key, Last-Event-ID");
            response.setHeader("Access-Control-Max-Age", "600");
        }
        response.setStatus(HttpServletResponse.SC_NO_CONTENT);
    }
}
// endregion 跨域
