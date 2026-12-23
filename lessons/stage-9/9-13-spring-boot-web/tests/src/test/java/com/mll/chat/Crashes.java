package com.mll.chat;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.Callable;
import java.util.concurrent.atomic.AtomicReference;
import org.aopalliance.intercept.MethodInterceptor;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.core.task.AsyncTaskExecutor;

/**
 * 记下练习的后台线程里没有人接住的异常。响应因此不结束时，说明里写出原文和位置，不用等满时限。
 * 交给 submit 的任务，异常只留在 Future 里，日志里也看不到，所以在执行器这一层记。
 */
final class Crashes implements BeanPostProcessor {
    private static final Path SOURCES = Path.of("src/main/java");
    private static final AtomicReference<Throwable> FIRST = new AtomicReference<>();

    /** 练习自己新建的线程，异常会走到这里。 */
    static void watchThreads() {
        Thread.UncaughtExceptionHandler before = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, thrown) -> {
            FIRST.compareAndSet(null, thrown);
            if (before != null) before.uncaughtException(thread, thrown);
        });
    }

    static void forget() {
        FIRST.set(null);
    }

    static boolean any() {
        return FIRST.get() != null;
    }

    /** 没有异常时是空的。 */
    static String describe() {
        Throwable thrown = FIRST.get();
        if (thrown == null) return "";
        String text = "；后台线程里抛出了异常，没有人接住：" + thrown;
        for (StackTraceElement frame : thrown.getStackTrace()) {
            String type = frame.getClassName();
            String folder = type.substring(0, type.lastIndexOf('.') + 1).replace('.', '/');
            Path file = SOURCES.resolve(folder + frame.getFileName());
            if (frame.getFileName() == null || !Files.exists(file)) continue;
            String display = System.getenv().getOrDefault("MLL_JUDGE_DISPLAY", "");
            return text + "（" + display + file.toString().replace('\\', '/') + " 第 " + frame.getLineNumber() + " 行）";
        }
        return text;
    }

    @Override
    public Object postProcessAfterInitialization(Object bean, String name) {
        if (!(bean instanceof AsyncTaskExecutor)) return bean;
        ProxyFactory factory = new ProxyFactory(bean);
        factory.setProxyTargetClass(true);
        factory.addAdvice((MethodInterceptor) call -> {
            Object[] arguments = call.getArguments();
            for (int i = 0; i < arguments.length; i++) {
                if (arguments[i] instanceof Runnable task) arguments[i] = watched(task);
                else if (arguments[i] instanceof Callable<?> task) arguments[i] = watched(task);
            }
            return call.proceed();
        });
        return factory.getProxy();
    }

    private static Runnable watched(Runnable task) {
        return () -> {
            try {
                task.run();
            } catch (RuntimeException | Error thrown) {
                FIRST.compareAndSet(null, thrown);
                throw thrown;
            }
        };
    }

    private static <T> Callable<T> watched(Callable<T> task) {
        return () -> {
            try {
                return task.call();
            } catch (Exception | Error thrown) {
                FIRST.compareAndSet(null, thrown);
                throw thrown;
            }
        };
    }
}
