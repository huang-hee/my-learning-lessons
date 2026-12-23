package demo;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.context.ApplicationContext;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

@SpringBootTest(
        webEnvironment = WebEnvironment.RANDOM_PORT,
        properties = "server.address=127.0.0.1")
class OneMockMoreTest implements RealDatabase {
    @MockitoBean
    private SessionService sessions;

    @Test
    @DisplayName("只多了一个替身，要另起一个容器")
    void contents(@Autowired ApplicationContext context) {}
}
