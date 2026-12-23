package demo.threads;

import demo.Client;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.core.task.AsyncTaskExecutor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

/** 每条回复生成 1 秒，分 5 片。看是谁在等模型，同时来 24 个请求要多久。 */
@SpringBootApplication
public class WhoWaits {
    public static void main(String[] args) throws Exception {
        String[] few = {"--server.tomcat.threads.max=4", "--server.tomcat.threads.min-spare=1"};
        System.out.println("① 平台线程：Tomcat 最多 4 个线程，任务执行器用默认配置");
        try (var app = SpringApplication.run(WhoWaits.class, few)) {
            for (String path : List.of("/direct", "/body", "/emitter")) crowd(new Client(app), path);
        }
        System.out.println("② 打开 spring.threads.virtual.enabled");
        try (var app = SpringApplication.run(WhoWaits.class, few[0], "--spring.threads.virtual.enabled=true")) {
            for (String path : List.of("/direct", "/body", "/emitter")) crowd(new Client(app), path);
        }
    }

    private static void crowd(Client client, String path) throws InterruptedException {
        long start = System.nanoTime();
        List<Thread> users = new ArrayList<>();
        String[] first = new String[1];
        for (int i = 0; i < 24; i++) {
            boolean show = i == 0;
            users.add(Thread.startVirtualThread(() -> {
                try {
                    String body = client.get(path).body();
                    if (show) first[0] = body.lines().findFirst().orElse("");
                } catch (IOException | InterruptedException e) {
                    System.out.println("   请求失败：" + e);
                }
            }));
        }
        for (Thread user : users) user.join();
        long used = (System.nanoTime() - start) / 1_000_000;
        System.out.printf("   %-9s 24 个请求共用 %4d 毫秒，发送线程：%s%n", path, used, first[0]);
    }

    @RestController
    static class Replies {
        private final AsyncTaskExecutor executor;

        Replies(AsyncTaskExecutor applicationTaskExecutor) {
            this.executor = applicationTaskExecutor;
        }

        // region direct
        @GetMapping("/direct")
        void direct(HttpServletResponse response) throws IOException {
            write(response.getOutputStream());
        }
        // endregion direct

        // region body
        @GetMapping("/body")
        StreamingResponseBody body() {
            return Replies::write;
        }
        // endregion body

        // region emitter
        @GetMapping("/emitter")
        SseEmitter emitter() {
            SseEmitter emitter = new SseEmitter(0L);
            executor.execute(() -> {
                try {
                    for (int i = 0; i < 5; i++) {
                        emitter.send(currentThread());
                        pause();
                    }
                    emitter.complete();
                } catch (IOException e) {
                    // 客户端断开了
                }
            });
            return emitter;
        }
        // endregion emitter

        private static void write(OutputStream out) throws IOException {
            for (int i = 0; i < 5; i++) {
                out.write((currentThread() + "\n").getBytes(StandardCharsets.UTF_8));
                out.flush();
                pause();
            }
        }

        private static String currentThread() {
            Thread now = Thread.currentThread();
            return now.getName() + (now.isVirtual() ? "（虚拟）" : "");
        }

        private static void pause() {
            try {
                Thread.sleep(200);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
    }
}
