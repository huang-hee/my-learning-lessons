package demo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Captor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

// region mockito
@ExtendWith(MockitoExtension.class)
class MockitoTest {
    @Mock
    private Titles titles;

    @Mock
    private Mailer mailer;

    @Captor
    private ArgumentCaptor<String> text;

    @Test
    @DisplayName("邮件里写了几件、每件的标题")
    void mailContent() {
        when(titles.find("s1")).thenReturn("写周报");
        when(titles.find("s2")).thenReturn("订机票");

        new Digest(titles, mailer).send("ada", List.of("s1", "s2"));

        verify(mailer).send(eq("ada"), text.capture());
        assertThat(text.getValue()).contains("2 件", "写周报", "订机票");
    }
    // endregion mockito

    // region strict
    @Test
    @DisplayName("准备了用不到的返回值")
    void unusedStub() {
        when(titles.find("s1")).thenReturn("写周报");
        when(titles.find("s9")).thenReturn("没有人查它");

        new Digest(titles, mailer).send("ada", List.of("s1"));
        verify(mailer).send(any(), any());
    }
    // endregion strict

    @Test
    @DisplayName("没有准备返回值")
    void missingStub() {
        // region missing
        new Digest(titles, mailer).send("ada", List.of("s1"));
        verify(mailer).send("ada", "今天完成了 1 件：写周报");
        // endregion missing
    }
}
