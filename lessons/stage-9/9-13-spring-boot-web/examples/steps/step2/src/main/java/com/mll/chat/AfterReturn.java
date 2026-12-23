package com.mll.chat;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.task.AsyncTaskExecutor;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.RequestAttributes;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.servlet.AsyncHandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** 等控制器返回、emitter 接上连接以后，再开始执行交给它的任务。 */
@Component
public class AfterReturn implements AsyncHandlerInterceptor, WebMvcConfigurer {
    private static final String TASK = AfterReturn.class.getName();

    private final AsyncTaskExecutor executor;

    public AfterReturn(AsyncTaskExecutor executor) {
        this.executor = executor;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(this);
    }

    // region after-return
    /** 在控制器的线程里调用：先把任务记在这个请求上，不执行。 */
    public void execute(Runnable task) {
        RequestContextHolder.currentRequestAttributes()
                .setAttribute(TASK, task, RequestAttributes.SCOPE_REQUEST);
    }

    /** emitter 已经接上连接，请求线程正要离开。 */
    @Override
    public void afterConcurrentHandlingStarted(
            HttpServletRequest request, HttpServletResponse response, Object handler) {
        if (request.getAttribute(TASK) instanceof Runnable task) {
            request.removeAttribute(TASK);
            executor.execute(task);
        }
    }
    // endregion after-return
}
