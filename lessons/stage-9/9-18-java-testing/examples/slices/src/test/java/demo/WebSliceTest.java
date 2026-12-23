package demo;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.context.ApplicationContext;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

@WebMvcTest(SessionController.class)
class WebSliceTest {
    @MockitoBean
    private SessionService sessions;

    @Test
    @DisplayName("只有 Spring MVC 和指定的控制器")
    void contents(@Autowired ApplicationContext context) {
        Contents.print("@WebMvcTest", context);
    }
}
