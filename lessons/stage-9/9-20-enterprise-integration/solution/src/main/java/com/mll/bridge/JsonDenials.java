package com.mll.bridge;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.security.web.access.AccessDeniedHandler;
import org.springframework.security.web.firewall.RequestRejectedException;
import org.springframework.security.web.firewall.RequestRejectedHandler;
import org.springframework.stereotype.Component;

/** 请求在过滤器链里被拒绝时，返回和业务错误一样格式的 JSON。 */
@Component
public class JsonDenials
        implements AuthenticationEntryPoint, AccessDeniedHandler, RequestRejectedHandler {
    private static final Logger log = LoggerFactory.getLogger(JsonDenials.class);

    private final ErrorWriter errors;

    JsonDenials(ErrorWriter errors) {
        this.errors = errors;
    }

    /** 不知道是谁：401。 */
    @Override
    public void commence(
            HttpServletRequest request,
            HttpServletResponse response,
            AuthenticationException error)
            throws IOException {
        errors.write(response, HttpStatus.UNAUTHORIZED, "unauthorized", "请先登录");
    }

    /**
     * 知道是谁，但不能做这件事，或者没带 CSRF 令牌：403。
     * 没登录的人提交时也没有 CSRF 令牌，会先走到这里，仍然告诉他先登录。
     */
    @Override
    public void handle(
            HttpServletRequest request,
            HttpServletResponse response,
            AccessDeniedException error)
            throws IOException {
        Authentication who = SecurityContextHolder.getContext().getAuthentication();
        if (who == null || who instanceof AnonymousAuthenticationToken) {
            commence(request, response, null);
            return;
        }
        errors.write(response, HttpStatus.FORBIDDEN, "forbidden", "没有权限");
    }

    /** 地址里有 // 这样不规范的写法，Spring Security 不往下传：400。 */
    @Override
    public void handle(
            HttpServletRequest request,
            HttpServletResponse response,
            RequestRejectedException error)
            throws IOException {
        errors.write(response, HttpStatus.BAD_REQUEST, "invalid_request", "请求的地址不规范");
    }

    /** 从身份提供方回来以后没登录成：401。原因写进日志，不告诉浏览器。 */
    public void loginFailed(
            HttpServletRequest request,
            HttpServletResponse response,
            AuthenticationException error)
            throws IOException {
        // 只记错误码：说明里可能带着身份提供方返回的原文
        log.warn("登录失败：{}", error instanceof OAuth2AuthenticationException known
                ? known.getError().getErrorCode()
                : error.getClass().getSimpleName());
        errors.write(response, HttpStatus.UNAUTHORIZED, "login_failed", "登录没有成功，请重新登录");
    }
}
