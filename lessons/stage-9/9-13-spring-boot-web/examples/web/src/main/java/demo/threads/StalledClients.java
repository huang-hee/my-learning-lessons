package demo.threads;

import demo.Client;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.task.AsyncTaskExecutor;
import org.springframework.stereotype.Component;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.RequestAttributes;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.servlet.AsyncHandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/** 3 个客户端发来请求就停住不收，看别的请求还能不能得到响应。 */
@SpringBootApplication
public class StalledClients {
    private static final String PIECE = "长".repeat(200_000);

    public static void main(String[] args) throws Exception {
        // 载体线程限制成 4 个，3 个客户端就够看清楚
        System.setProperty("jdk.virtualThreadScheduler.parallelism", "4");
        try (var app = SpringApplication.run(StalledClients.class, "--spring.threads.virtual.enabled=true")) {
            System.out.println("没有人停住时，/ping " + ping(app));
            measure(app, "/right-away");
            measure(app, "/after-return");
        }
    }

    private static void measure(ConfigurableApplicationContext app, String path) throws Exception {
        List<Socket> stalled = new ArrayList<>();
        for (int i = 0; i < 3; i++) stalled.add(connectAndStop(app, path));
        Thread.sleep(500);
        System.out.println("3 个客户端请求 " + path + " 以后停住，/ping " + ping(app));
        // 连接关掉，写的一方就会出错退出
        for (Socket socket : stalled) socket.close();
        Thread.sleep(500);
    }

    private static Socket connectAndStop(ConfigurableApplicationContext app, String path) throws IOException {
        int port = app.getEnvironment().getRequiredProperty("local.server.port", Integer.class);
        Socket socket = new Socket();
        socket.setReceiveBufferSize(4096);
        socket.connect(new InetSocketAddress("127.0.0.1", port));
        String request = "GET " + path + " HTTP/1.1\r\nHost: localhost\r\n\r\n";
        socket.getOutputStream().write(request.getBytes(StandardCharsets.US_ASCII));
        return socket;
    }

    private static String ping(ConfigurableApplicationContext app) throws Exception {
        long start = System.nanoTime();
        var answer = CompletableFuture.supplyAsync(() -> {
            try {
                return new Client(app).get("/ping").body();
            } catch (IOException | InterruptedException e) {
                return e.toString();
            }
        });
        try {
            answer.get(3, TimeUnit.SECONDS);
            return "用了 " + (System.nanoTime() - start) / 1_000_000 + " 毫秒";
        } catch (TimeoutException e) {
            return "等了 3 秒，没有响应";
        }
    }

    @RestController
    static class ReplyController {
        private final AsyncTaskExecutor executor;
        private final AfterReturn afterReturn;

        ReplyController(AsyncTaskExecutor executor, AfterReturn afterReturn) {
            this.executor = executor;
            this.afterReturn = afterReturn;
        }

        @GetMapping("/ping")
        String ping() {
            return "pong";
        }

        // region right-away
        @GetMapping("/right-away")
        SseEmitter rightAway() {
            SseEmitter emitter = new SseEmitter(0L);
            executor.execute(() -> sendAll(emitter));
            doSomethingElse();
            return emitter;
        }
        // endregion right-away

        @GetMapping("/after-return")
        SseEmitter afterReturn() {
            SseEmitter emitter = new SseEmitter(0L);
            afterReturn.execute(() -> sendAll(emitter));
            doSomethingElse();
            return emitter;
        }
    }

    /** 返回之前还有点别的事，比如写一条记录。 */
    private static void doSomethingElse() {
        try {
            Thread.sleep(20);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /** 内容是现成的，每毫秒给出一大片。 */
    private static void sendAll(SseEmitter emitter) {
        try {
            for (int i = 0; i < 1000; i++) {
                emitter.send(PIECE);
                Thread.sleep(1);
            }
        } catch (IOException | IllegalStateException | InterruptedException e) {
            // 客户端断开了
        } finally {
            emitter.complete();
        }
    }

    /** emitter 接上连接以后，再开始执行任务。 */
    @Component
    static class AfterReturn implements AsyncHandlerInterceptor, WebMvcConfigurer {
        private static final String TASK = AfterReturn.class.getName();
        private final AsyncTaskExecutor executor;

        AfterReturn(AsyncTaskExecutor executor) {
            this.executor = executor;
        }

        @Override
        public void addInterceptors(InterceptorRegistry registry) {
            registry.addInterceptor(this);
        }

        void execute(Runnable task) {
            RequestContextHolder.currentRequestAttributes()
                    .setAttribute(TASK, task, RequestAttributes.SCOPE_REQUEST);
        }

        @Override
        public void afterConcurrentHandlingStarted(
                HttpServletRequest request, HttpServletResponse response, Object handler) {
            if (request.getAttribute(TASK) instanceof Runnable task) {
                request.removeAttribute(TASK);
                executor.execute(task);
            }
        }
    }
}
