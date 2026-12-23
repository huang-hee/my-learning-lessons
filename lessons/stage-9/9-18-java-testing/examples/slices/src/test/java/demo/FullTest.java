package demo;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.context.ApplicationContext;

@SpringBootTest(
        webEnvironment = WebEnvironment.RANDOM_PORT,
        properties = "server.address=127.0.0.1")
class FullTest implements RealDatabase {
    @Test
    @DisplayName("整个应用，监听一个随机端口")
    void contents(@Autowired ApplicationContext context) {
        Contents.print("@SpringBootTest", context);
    }
}
