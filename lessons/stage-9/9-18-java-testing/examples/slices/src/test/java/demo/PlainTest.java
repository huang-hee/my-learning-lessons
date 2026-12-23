package demo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.Optional;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class PlainTest {
    @Test
    @DisplayName("直接 new，不启动 Spring")
    void title() {
        var sessions = mock(SessionRepository.class);
        when(sessions.findById("s1")).thenReturn(Optional.of(new Session("s1", "写周报")));
        assertThat(new SessionService(sessions).title("s1")).isEqualTo("写周报");
    }
}
