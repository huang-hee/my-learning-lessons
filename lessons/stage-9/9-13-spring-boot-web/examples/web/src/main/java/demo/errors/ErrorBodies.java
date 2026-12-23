package demo.errors;

import com.fasterxml.jackson.annotation.JsonInclude;
import demo.Client;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.Map;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.validation.FieldError;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.server.ResponseStatusException;

public class ErrorBodies {
    // region controller
    record NewNote(@NotBlank(message = "标题不能为空") String title) {}

    @RestController
    static class NoteController {
        @PostMapping("/notes")
        NewNote create(@Valid @RequestBody NewNote note) {
            return note;
        }
    }
    // endregion controller

    /** 只为看清格式，省略了 message。 */
    @JsonInclude(JsonInclude.Include.NON_EMPTY)
    record Body(String code, Map<String, ?> details) {}

    // region advice
    @RestControllerAdvice
    static class Errors {
        @ExceptionHandler
        ResponseEntity<Object> invalidField(MethodArgumentNotValidException e) {
            List<String> fields =
                    e.getFieldErrors().stream().map(FieldError::getField).toList();
            return ResponseEntity.badRequest()
                    .body(error("invalid_request", Map.of("fields", fields)));
        }

        @ExceptionHandler
        ResponseEntity<Object> unreadable(HttpMessageNotReadableException e) {
            return ResponseEntity.badRequest()
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(error("invalid_json", Map.of()));
        }

        @ExceptionHandler
        ResponseEntity<Object> status(ResponseStatusException e) {
            return ResponseEntity.status(e.getStatusCode())
                    .body(error("from_advice", Map.of()));
        }

        private static Map<String, Object> error(String code, Map<String, ?> details) {
            return Map.of("error", new Body(code, details));
        }
    }
    // endregion advice

    // region broken-filter
    static class BrokenFilter extends OncePerRequestFilter {
        @Override
        protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
                throws ServletException, IOException {
            if ("from=filter".equals(request.getQueryString())) {
                throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
            }
            chain.doFilter(request, response);
        }
    }
    // endregion broken-filter

    @Configuration
    @EnableAutoConfiguration
    @Import(NoteController.class)
    static class Plain {}

    @Configuration
    @EnableAutoConfiguration
    @Import({NoteController.class, Errors.class, BrokenFilter.class})
    static class WithAdvice {}

    public static void main(String[] args) throws Exception {
        try (var app = SpringApplication.run(Plain.class)) {
            show("① 什么都不配", app, "{\"title\":\"\"}", "application/json");
        }
        try (var app = SpringApplication.run(Plain.class, "--spring.mvc.problemdetails.enabled=true")) {
            show("② 打开 spring.mvc.problemdetails.enabled", app, "{\"title\":\"\"}", "application/json");
        }
        try (var app = SpringApplication.run(WithAdvice.class)) {
            show("③ 自己的 @RestControllerAdvice", app, "{\"title\":\"\"}", "application/json");
            show("④ 同样的请求，只是带上 Accept: text/event-stream", app, "{\"title\":\"\"}", "text/event-stream");
            show("⑤ JSON 不完整，也带上 Accept: text/event-stream", app, "{\"title\":", "text/event-stream");
            show("⑥ 异常从过滤器里抛出来", app, "{\"title\":\"周报\"}", "application/json", "/notes?from=filter");
        }
    }

    private static void show(String title, ConfigurableApplicationContext app, String json, String accept)
            throws Exception {
        show(title, app, json, accept, "/notes");
    }

    private static void show(
            String title, ConfigurableApplicationContext app, String json, String accept, String path)
            throws Exception {
        HttpResponse<String> response = new Client(app).post(path, json, accept);
        System.out.println(title);
        System.out.println("   " + response.statusCode() + " "
                + response.headers().firstValue("Content-Type").orElse("没有 Content-Type"));
        System.out.println("   " + (response.body().isEmpty() ? "（响应体是空的）" : response.body()));
    }
}
