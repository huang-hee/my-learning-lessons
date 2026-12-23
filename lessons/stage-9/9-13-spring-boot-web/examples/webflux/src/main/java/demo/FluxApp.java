package demo;

import java.time.Duration;
import java.util.stream.IntStream;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.Flux;

@SpringBootApplication
public class FluxApp {
    public static void main(String[] args) {
        // 只留 1 个事件循环线程，和 Node 一样，看得更清楚
        System.setProperty("reactor.netty.ioWorkerCount", "1");
        String[] options = {
            "--server.address=127.0.0.1", "--server.port=0", "--spring.main.banner-mode=off", "--logging.level.root=error", "--logging.level.io.netty=off"
        };
        try (var app = SpringApplication.run(FluxApp.class, options)) {
            var http = WebClient.create("http://127.0.0.1:" + app.getEnvironment().getProperty("local.server.port"));
            for (String path : new String[] {"/flux", "/blocking"}) {
                long start = System.nanoTime();
                String first = Flux.fromStream(IntStream.range(0, 24).boxed())
                        .flatMap(i -> http.get().uri(path).retrieve().bodyToFlux(String.class).collectList())
                        .map(list -> list.getFirst())
                        .collectList()
                        .block()
                        .getFirst();
                System.out.printf("%-9s 24 个请求共用 %5d 毫秒，发送线程：%s%n",
                        path, (System.nanoTime() - start) / 1_000_000, first);
            }
        }
    }

    @RestController
    static class Replies {
        // region flux
        @GetMapping(path = "/flux", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
        Flux<String> flux() {
            return Flux.interval(Duration.ofMillis(200))
                .take(5)
                .map(i -> Thread.currentThread().getName());
        }
        // endregion flux

        // region blocking
        @GetMapping(path = "/blocking", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
        Flux<String> blocking() {
            return Flux.range(0, 5).map(i -> {
                sleep();
                return Thread.currentThread().getName();
            });
        }
        // endregion blocking

        private static void sleep() {
            try {
                Thread.sleep(200);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
    }
}
