package demo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** 这几条故意失败，用来看失败时的说明。 */
class FailureMessageTest {
    // region messages
    private final List<String> tools = List.of("read_file", "write_file");

    @Test
    @DisplayName("assertTrue")
    void withTrue() {
        assertTrue(tools.contains("delete_file"));
    }

    @Test
    @DisplayName("AssertJ")
    void withAssertJ() {
        assertThat(tools).contains("delete_file");
    }

    @Test
    @DisplayName("assertAll")
    void withAll() {
        assertAll(
                () -> assertEquals(3, tools.size()),
                () -> assertEquals("list_files", tools.get(0)));
    }
    // endregion messages
}
