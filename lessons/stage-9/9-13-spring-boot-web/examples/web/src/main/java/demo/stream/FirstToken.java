package demo.stream;

import demo.Client;
import java.io.IOException;
import java.util.List;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@SpringBootApplication
public class FirstToken {
    private static final String ONE_SECOND = "--spring.mvc.async.request-timeout=1s";
    static final List<String> PIECES = List.of("流式", "回复", "是", "一片片", "来的");

    public static void main(String[] args) throws Exception {
        try (var app = SpringApplication.run(FirstToken.class, ONE_SECOND)) {
            Client client = new Client(app);
            System.out.println("① 先发完，再返回 emitter");
            client.printLines("/collected");
            System.out.println("② 先返回 emitter，在另一个线程里发");
            client.printLines("/streamed");
            System.out.println("③ new SseEmitter() 不写时限，这里把默认值改成了 1 秒");
            client.printLines("/default-timeout");
            // 等服务端发下一片，看它会得到什么
            Thread.sleep(600);
        }
    }

    // region send
    /** 模型每 400 毫秒生成一片。 */
    private static void sendAll(SseEmitter emitter) {
        try {
            for (String token : PIECES) {
                Thread.sleep(400);
                emitter.send(token);
            }
            emitter.send("[DONE]");
            emitter.complete();
        } catch (IOException | IllegalStateException | InterruptedException e) {
            System.out.println("             服务端发不出去了：" + e.getMessage());
        }
    }
    // endregion send

    @RestController
    static class ReplyController {
        // region wrong
        @GetMapping("/collected")
        SseEmitter collected() {
            SseEmitter emitter = new SseEmitter(0L);
            sendAll(emitter);
            return emitter;
        }
        // endregion wrong

        // region right
        @GetMapping("/streamed")
        SseEmitter streamed() {
            SseEmitter emitter = new SseEmitter(0L);
            Thread.startVirtualThread(() -> sendAll(emitter));
            return emitter;
        }
        // endregion right

        // region default-timeout
        @GetMapping("/default-timeout")
        SseEmitter defaultTimeout() {
            SseEmitter emitter = new SseEmitter();
            Thread.startVirtualThread(() -> sendAll(emitter));
            return emitter;
        }
        // endregion default-timeout
    }
}
