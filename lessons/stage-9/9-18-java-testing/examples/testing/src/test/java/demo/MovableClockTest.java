package demo;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class MovableClockTest {
    // region clock
    /** 只有调用 advance 才会往前走的时钟。 */
    static class MovableClock extends Clock {
        private Instant now = Instant.parse("2026-01-02T12:00:00Z");

        void advance(Duration duration) {
            now = now.plus(duration);
        }

        @Override
        public Instant instant() {
            return now;
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }
    }
    // endregion clock

    @Test
    @DisplayName("过一小时，不用真的等一小时")
    void advance() {
        var clock = new MovableClock();
        Instant before = clock.instant();
        clock.advance(Duration.ofHours(1));
        assertThat(clock.instant()).isEqualTo(before.plusSeconds(3600));
    }
}
