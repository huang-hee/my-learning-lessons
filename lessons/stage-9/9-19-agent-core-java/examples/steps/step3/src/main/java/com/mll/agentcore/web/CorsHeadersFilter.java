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
        // TODO 第 8 步：来源在白名单里时加放行头；OPTIONS 请求直接返回 204，不再往后走。
        chain.doFilter(request, response);
    }
}
// endregion 跨域
