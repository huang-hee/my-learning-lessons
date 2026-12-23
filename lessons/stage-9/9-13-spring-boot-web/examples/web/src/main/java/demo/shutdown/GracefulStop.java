package demo.shutdown;

import demo.Client;
import java.io.IOException;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/** 回复发到一半时停机，客户端看到什么。 */
@SpringBootApplication
public class GracefulStop {
    public static void main(String[] args) throws Exception {
        run("① server.shutdown=immediate", "--server.shutdown=immediate");
        run("② 默认的 graceful", "--server.shutdown=graceful");
        run("③ graceful，但最多只等 500 毫秒", "--spring.lifecycle.timeout-per-shutdown-phase=500ms");
    }

    private static void run(String title, String option) throws InterruptedException {
        System.out.println(title);
        var app = SpringApplication.run(GracefulStop.class, option);
        Client client = new Client(app);
        Thread reader = Thread.startVirtualThread(() -> {
            try {
                client.printLines("/reply");
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        });
        Thread.sleep(700);
        long start = System.nanoTime();
        app.close();
        System.out.printf("   停机用了 %d 毫秒%n", (System.nanoTime() - start) / 1_000_000);
        reader.join();
    }

    @RestController
    static class ReplyController {
        @GetMapping("/reply")
        SseEmitter reply() {
            SseEmitter emitter = new SseEmitter(0L);
            Thread.startVirtualThread(() -> {
                try {
                    for (int i = 1; i <= 10; i++) {
                        emitter.send("第 " + i + " 片");
                        Thread.sleep(400);
                    }
                    emitter.send("[DONE]");
                    emitter.complete();
                } catch (IOException | IllegalStateException | InterruptedException e) {
                    // 连接已经断了
                }
            });
            return emitter;
        }
    }
}
