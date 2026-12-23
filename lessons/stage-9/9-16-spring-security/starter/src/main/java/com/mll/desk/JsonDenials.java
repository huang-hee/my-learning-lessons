package com.mll.desk;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.security.web.access.AccessDeniedHandler;
import org.springframework.stereotype.Component;

/** 请求在过滤器链里被拒绝时，返回和业务错误一样格式的 JSON。 */
@Component
public class JsonDenials implements AuthenticationEntryPoint, AccessDeniedHandler {
    private final ObjectMapper json;

    JsonDenials(ObjectMapper json) {
        this.json = json;
    }

    /** 不知道是谁：401。 */
    @Override
    public void commence(
            HttpServletRequest request,
            HttpServletResponse response,
            AuthenticationException error)
            throws IOException {
        response.setHeader(HttpHeaders.WWW_AUTHENTICATE, "Bearer");
        write(response, 401, ErrorBody.of("unauthorized", "没有带访问令牌，或者令牌无效"));
    }

    /** 知道是谁，但不能做这件事：403。 */
    @Override
    public void handle(
            HttpServletRequest request,
            HttpServletResponse response,
            AccessDeniedException error)
            throws IOException {
        write(response, 403, ErrorBody.of("forbidden", "没有权限"));
    }

    private void write(HttpServletResponse response, int status, ErrorBody body)
            throws IOException {
        response.setStatus(status);
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.setCharacterEncoding("UTF-8");
        json.writeValue(response.getWriter(), body);
    }
}
