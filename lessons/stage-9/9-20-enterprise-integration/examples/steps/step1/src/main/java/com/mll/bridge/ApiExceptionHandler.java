package com.mll.bridge;

import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.validation.FieldError;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

/** 把异常统一翻译成错误响应，和 9.13 的写法一样。 */
@RestControllerAdvice
public class ApiExceptionHandler extends ResponseEntityExceptionHandler {
    private static final Logger log = LoggerFactory.getLogger(ApiExceptionHandler.class);

    @ExceptionHandler
    ResponseEntity<Object> refused(ApiException e) {
        return json(e.status(), e.body());
    }

    /** 没想到的错误：原因写进日志，不告诉调用方。 */
    @ExceptionHandler
    ResponseEntity<Object> unexpected(RuntimeException e) {
        log.error("请求处理失败", e);
        return json(
                HttpStatus.INTERNAL_SERVER_ERROR,
                ApiError.of("internal_error", "服务出错了，请稍后再试"));
    }

    @Override
    protected ResponseEntity<Object> handleMethodArgumentNotValid(
            MethodArgumentNotValidException e,
            HttpHeaders headers,
            HttpStatusCode status,
            WebRequest request) {
        List<String> fields = e.getBindingResult().getFieldErrors().stream()
                .map(FieldError::getField)
                .distinct()
                .sorted()
                .toList();
        return json(status, ApiError.ofFields(fields));
    }

    @Override
    protected ResponseEntity<Object> handleHttpMessageNotReadable(
            HttpMessageNotReadableException e,
            HttpHeaders headers,
            HttpStatusCode status,
            WebRequest request) {
        return json(status, ApiError.of("invalid_json", "请求体不是合法的 JSON"));
    }

    /** 其余由 Spring MVC 抛出的异常，如 404、405、缺请求头：只换响应体。 */
    @Override
    protected ResponseEntity<Object> handleExceptionInternal(
            Exception e,
            Object body,
            HttpHeaders headers,
            HttpStatusCode status,
            WebRequest request) {
        String code = status.value() == 400
                ? "invalid_request"
                : HttpStatus.valueOf(status.value()).name().toLowerCase();
        return ResponseEntity.status(status)
                .headers(headers)
                .contentType(MediaType.APPLICATION_JSON)
                .body(ApiError.of(code, "请求没有被处理"));
    }

    private static ResponseEntity<Object> json(HttpStatusCode status, ApiError body) {
        return ResponseEntity.status(status)
                .contentType(MediaType.APPLICATION_JSON)
                .body(body);
    }
}
