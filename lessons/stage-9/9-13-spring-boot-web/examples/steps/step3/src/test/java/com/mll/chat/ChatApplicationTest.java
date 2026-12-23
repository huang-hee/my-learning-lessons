package com.mll.chat;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.boot.test.web.server.LocalServerPort;

/** 自己的测试写在这里，用 mvn test 运行。它会在随机端口上启动整个应用，只监听、只连 127.0.0.1。 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "server.address=127.0.0.1")
class ChatApplicationTest {
    @LocalServerPort
    private int port;

    @Autowired
    private TestRestTemplate http;

    @Test
    void healthIsUp() {
        String url = "http://127.0.0.1:" + port + "/actuator/health";
        assertEquals("{\"status\":\"UP\"}", http.getForObject(url, String.class));
    }
}
