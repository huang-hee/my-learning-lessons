package demo.path;

import demo.Client;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.core.MethodParameter;
import org.springframework.http.MediaType;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyAdvice;

@SpringBootApplication
public class RequestPath {
    public static void main(String[] args) throws Exception {
        try (var app = SpringApplication.run(RequestPath.class, args)) {
            Client client = new Client(app);
            System.out.println("① 正常的请求");
            System.out.println("   响应体：" + client.get("/sessions/7/messages?limit=2").body());
            System.out.println("② 地址不存在");
            System.out.println("   状态码：" + client.get("/nope").statusCode());
            System.out.println("③ 地址对，方法不对：DELETE");
            System.out.println("   状态码：" + client.delete("/sessions/7/messages").statusCode());
        }
    }

    static void step(String text) {
        System.out.printf("   [%s] %s%n", Thread.currentThread().getName(), text);
    }

    // region controller
    record Message(String role, String content) {}

    @RestController
    static class MessageController {
        @GetMapping("/sessions/{sessionId}/messages")
        Message latest(
                @PathVariable long sessionId,
                @RequestParam(defaultValue = "20") int limit,
                @RequestHeader(name = "X-User", required = false) String user) {
            step("控制器　sessionId=" + sessionId + "，limit=" + limit + "，user=" + user);
            return new Message("user", "你好");
        }
    }
    // endregion controller

    // region filter
    @Component
    static class TraceFilter extends OncePerRequestFilter {
        @Override
        protected void doFilterInternal(
                HttpServletRequest request, HttpServletResponse response, FilterChain chain)
                throws ServletException, IOException {
            step("过滤器　进入 " + request.getRequestURI());
            chain.doFilter(request, response);
            step("过滤器　离开，状态码 " + response.getStatus());
        }
    }
    // endregion filter

    // region interceptor
    @Component
    static class TraceInterceptor implements HandlerInterceptor, WebMvcConfigurer {
        @Override
        public void addInterceptors(InterceptorRegistry registry) {
            registry.addInterceptor(this);
        }

        @Override
        public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
            // 不一定是控制器的方法：找静态文件、转发到错误页时，也会经过这里
            step("拦截器　" + (handler instanceof HandlerMethod method
                    ? "要调用的方法是 " + method.getMethod().getName()
                    : "handler 是 " + handler.getClass().getSimpleName()));
            return true;
        }

        @Override
        public void afterCompletion(
                HttpServletRequest request, HttpServletResponse response, Object handler, Exception failure) {
            step("拦截器　处理完了");
        }
    }
    // endregion interceptor

    /** 只为了看到选中了哪个消息转换器。 */
    @RestControllerAdvice
    static class TraceConverter implements ResponseBodyAdvice<Object> {
        @Override
        public boolean supports(MethodParameter type, Class<? extends HttpMessageConverter<?>> converter) {
            return true;
        }

        @Override
        public Object beforeBodyWrite(
                Object body,
                MethodParameter type,
                MediaType contentType,
                Class<? extends HttpMessageConverter<?>> converter,
                ServerHttpRequest request,
                ServerHttpResponse response) {
            step("消息转换　" + converter.getSimpleName() + "，写成 " + contentType);
            return body;
        }
    }
}
