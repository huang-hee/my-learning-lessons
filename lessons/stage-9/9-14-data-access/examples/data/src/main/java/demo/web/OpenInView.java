package demo.web;

import com.zaxxer.hikari.HikariDataSource;
import demo.nplusone.Session;
import jakarta.persistence.EntityManager;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse.BodyHandlers;
import java.util.concurrent.CompletableFuture;
import java.util.stream.IntStream;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.autoconfigure.domain.EntityScan;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

/** open-in-view 打开时，连接要等整个请求结束才还。 */
@SpringBootApplication
@EntityScan(basePackageClasses = Session.class)
public class OpenInView {
    @RestController
    static class AskController {
        private final EntityManager entities;
        private final HikariDataSource pool;

        AskController(EntityManager entities, HikariDataSource pool) {
            this.entities = entities;
            this.pool = pool;
        }

        // region ask
        @GetMapping("/sessions/{id}/ask")
        String ask(@PathVariable String id) throws InterruptedException {
            entities.find(Session.class, id);
            int active = pool.getHikariPoolMXBean().getActiveConnections();
            // 等模型回答，这段时间用不到数据库
            Thread.sleep(1000);
            return "等模型时借出 " + active + " 个连接";
        }
        // endregion ask
    }

    public static void main(String[] args) {
        for (boolean open : new boolean[] {true, false}) {
            try (var app = SpringApplication.run(
                    OpenInView.class,
                    "--spring.main.web-application-type=servlet",
                    "--server.address=127.0.0.1",
                    "--server.port=0",
                    "--spring.jpa.open-in-view=" + open,
                    "--spring.datasource.hikari.maximum-pool-size=2")) {
                System.out.println("open-in-view=" + open);
                ask(app, 1);
                ask(app, 6);
            }
        }
    }

    private static void ask(ConfigurableApplicationContext app, int count) {
        String port = app.getEnvironment().getProperty("local.server.port");
        URI uri = URI.create("http://127.0.0.1:" + port + "/sessions/s1/ask");
        HttpRequest request = HttpRequest.newBuilder(uri).build();
        try (HttpClient client = HttpClient.newHttpClient()) {
            long start = System.nanoTime();
            var answers = IntStream.range(0, count)
                    .mapToObj(i -> client.sendAsync(request, BodyHandlers.ofString()))
                    .toList();
            String first = answers.getFirst().join().body();
            CompletableFuture.allOf(answers.toArray(CompletableFuture[]::new)).join();
            long millis = (System.nanoTime() - start) / 1_000_000;
            System.out.println("   " + count + " 个请求，共 " + millis + " 毫秒"
                    + (count == 1 ? "，" + first : ""));
        }
    }
}
