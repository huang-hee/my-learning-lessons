package com.mll.desk;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/** 控制器里抛出的业务异常怎么回答。 */
@RestControllerAdvice
public class ApiErrors {
    @ExceptionHandler
    @ResponseStatus(HttpStatus.NOT_FOUND)
    ErrorBody notFound(NoteNotFoundException error) {
        return ErrorBody.of("not_found", error.getMessage());
    }
}
