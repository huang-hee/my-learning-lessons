package com.mll.chat;

import jakarta.servlet.RequestDispatcher;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.web.servlet.error.ErrorController;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Spring MVC 外面出的错，如过滤器抛出的异常，容器会转发到这里。 */
@RestController
public class FallbackErrorController implements ErrorController {
    @RequestMapping("/error")
    ResponseEntity<ApiError> error(HttpServletRequest request) {
        Object code = request.getAttribute(RequestDispatcher.ERROR_STATUS_CODE);
        // 没有状态码：有人直接访问了 /error
        HttpStatus status = code instanceof Integer value
                ? HttpStatus.valueOf(value)
                : HttpStatus.NOT_FOUND;
        String reason = status == HttpStatus.INTERNAL_SERVER_ERROR
                ? "internal_error"
                : status.name().toLowerCase();
        return ResponseEntity.status(status)
                .contentType(MediaType.APPLICATION_JSON)
                .body(ApiError.of(reason, "请求没有被处理"));
    }
}
