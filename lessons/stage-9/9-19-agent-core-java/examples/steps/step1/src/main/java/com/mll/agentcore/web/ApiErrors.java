package com.mll.agentcore.web;

import com.mll.agentcore.Todo;
import com.mll.agentcore.service.ApiException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.NoHandlerFoundException;

// region 统一错误响应
/** 控制器里抛出的异常在这里变成响应。每个方法认领一类，参数类型最具体的优先。 */
@RestControllerAdvice
public class ApiErrors {

    private static final Logger log = LoggerFactory.getLogger(ApiErrors.class);

    @ExceptionHandler
    ResponseEntity<ErrorBody> api(ApiException e) {
        return ResponseEntity.status(e.status())
                .body(new ErrorBody(new ErrorBody.Detail(e.code(), e.getMessage(), e.details())));
    }

    /** 路径不存在、方法不支持，规格都要求 404；Spring 对后一种默认是 405。 */
    @ExceptionHandler({
        NoHandlerFoundException.class, HttpRequestMethodNotSupportedException.class
    })
    ResponseEntity<ErrorBody> noRoute() {
        return ResponseEntity.status(HttpStatus.NOT_FOUND)
                .body(ErrorBody.of("not_found", "没有这个接口"));
    }

    /** 还没写的部分。全部完成后，可以连同 Todo.java 一起删掉。 */
    @ExceptionHandler
    ResponseEntity<ErrorBody> unfinished(Todo e) {
        return ResponseEntity.status(HttpStatus.NOT_IMPLEMENTED)
                .contentType(MediaType.APPLICATION_JSON)
                .body(ErrorBody.of("not_implemented", e.getMessage()));
    }

    /**
     * 没预料到的错误：原因写进日志，不告诉调用方，里面可能有内部信息。
     *
     * <p>要写明是 JSON：事件流已经把响应类型设成 text/event-stream，不写明就照那个类型去写，写不出来。
     */
    @ExceptionHandler
    ResponseEntity<ErrorBody> unexpected(Throwable e) {
        log.error("处理请求时出现未预期的错误", e);
        return ResponseEntity.internalServerError()
                .contentType(MediaType.APPLICATION_JSON)
                .body(ErrorBody.of("internal_error", "服务内部错误"));
    }
}
// endregion 统一错误响应
