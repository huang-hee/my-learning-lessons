package demo;

import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.time.Duration;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

// region backoff
@DisplayName("重试间隔")
class BackoffTest {
    @ParameterizedTest(name = "第 {0} 次等 {1} 秒")
    @DisplayName("每次加倍，最多 30 秒")
    @CsvSource({"1, 1", "2, 2", "3, 4", "5, 16", "6, 30", "100, 30"})
    void doublesUntilTheCap(int attempt, long seconds) {
        assertEquals(Duration.ofSeconds(seconds), Backoff.delay(attempt));
    }

    @Nested
    @DisplayName("参数不对")
    class Invalid {
        @Test
        @DisplayName("0 和负数都报错，说明里写了从几开始")
        void rejects() {
            var error = assertThrows(
                    IllegalArgumentException.class, () -> Backoff.delay(0));
            assertAll(
                    () -> assertEquals("attempt 从 1 开始", error.getMessage()),
                    () -> assertThrows(error.getClass(), () -> Backoff.delay(-1)));
        }
    }
}
// endregion backoff
