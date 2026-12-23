package com.mll.chat;

// region imports
import jakarta.servlet.http.HttpServletResponse;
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
// endregion imports

/** 把异常统一翻译成错误响应，控制器里不写 try/catch。 */
@RestControllerAdvice
public class ApiExceptionHandler extends ResponseEntityExceptionHandler {
    private static final Logger log = LoggerFactory.getLogger(ApiExceptionHandler.class);

    // region invalid
    /** JSON 格式没问题，但字段的值不合要求。 */
    @Override
    protected ResponseEntity<Object> handleMethodArgumentNotValid(
            MethodArgumentNotValidException e,
            HttpHeaders headers,
            HttpStatusCode status,
            WebRequest request) {
        List<FieldError> errors = e.getBindingResult().getFieldErrors();
        List<String> fields =
                errors.stream().map(FieldError::getField).distinct().toList();
        String message = errors.getFirst().getDefaultMessage();
        return json(status, ApiError.ofFields(message, fields));
    }

    /** 请求体根本读不出来：不是 JSON，或者类型对不上。 */
    @Override
    protected ResponseEntity<Object> handleHttpMessageNotReadable(
            HttpMessageNotReadableException e,
            HttpHeaders headers,
            HttpStatusCode status,
            WebRequest request) {
        return json(status, ApiError.of("invalid_json", "请求体不是合法的 JSON"));
    }
    // endregion invalid

    // region others
    /** 其余由 Spring MVC 抛出的异常，如 404、405：只换响应体。 */
    @Override
    protected ResponseEntity<Object> handleExceptionInternal(
            Exception e,
            Object body,
            HttpHeaders headers,
            HttpStatusCode status,
            WebRequest request) {
        String reason = HttpStatus.valueOf(status.value()).name().toLowerCase();
        return ResponseEntity.status(status)
                .headers(headers)
                .contentType(MediaType.APPLICATION_JSON)
                .body(ApiError.of(reason, "请求没有被处理"));
    }
    // endregion others

    // region unexpected
    /** 没想到的异常：原文只进日志。 */
    @ExceptionHandler
    ResponseEntity<Object> unexpected(Exception e, HttpServletResponse response) {
        if (response.isCommitted()) {
            // 响应已经开始，改不了了。多半是客户端断开，或一直不收
            log.info("响应没有发完：{}", e.toString());
            return null;
        }
        log.error("没有处理的异常", e);
        ApiError error = ApiError.of("internal_error", "服务内部出错了");
        return json(HttpStatus.INTERNAL_SERVER_ERROR, error);
    }
    // endregion unexpected

    // region model-failed
    @ExceptionHandler
    ResponseEntity<Object> modelFailed(ModelException e) {
        log.warn("模型出错", e);
        ApiError error = ApiError.of("upstream_error", "模型服务暂时不可用");
        return json(HttpStatus.BAD_GATEWAY, error);
    }
    // endregion model-failed

    // region json
    // 写明 JSON：请求带着 Accept: text/event-stream 时，不写响应体就是空的
    private static ResponseEntity<Object> json(HttpStatusCode status, ApiError body) {
        return ResponseEntity.status(status)
                .contentType(MediaType.APPLICATION_JSON)
                .body(body);
    }
    // endregion json
}
