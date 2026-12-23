package com.mll.agentcore.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.util.HashMap;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class SettingsTest {

    @Test
    @DisplayName("只给 API_KEYS 时，其余取默认值；列表去掉空白和空项")
    void defaults() {
        Settings settings = read(Map.of("API_KEYS", " a, b ,,"));
        assertThat(settings.apiKeys()).containsExactly("a", "b");
        assertThat(settings.host()).isEqualTo("127.0.0.1");
        assertThat(settings.port()).isEqualTo(4020);
        assertThat(settings.heartbeat()).isEqualTo(Duration.ofSeconds(15));
        assertThat(settings.corsOrigins()).isEmpty();
        assertThat(settings.llm().baseUrl()).isEqualTo("http://127.0.0.1:4010/v1");
    }

    @DisplayName("不合法的值指出是哪个变量")
    @ParameterizedTest(name = "{0}={1}")
    @CsvSource({
        "API_KEYS, ','",
        "PORT, +4020",
        "PORT, 0xFB4",
        "PORT, ４０２０",
        "PORT, 65536",
        "HEARTBEAT_MS, 0",
        "TOOL_TIMEOUT_MS, 1.5",
        "LLM_TIMEOUT_MS, 99999999999999999999999",
        "LLM_BASE_URL, ftp://127.0.0.1/v1",
        "LLM_BASE_URL, 127.0.0.1:4010"
    })
    void rejects(String name, String value) {
        assertThatThrownBy(() -> read(Map.of(name, value)))
                .isInstanceOf(StartupException.class)
                .hasMessageContaining(name);
    }

    private static Settings read(Map<String, String> overrides) {
        Map<String, String> env = new HashMap<>(Map.of("API_KEYS", "k"));
        env.putAll(overrides);
        return Settings.read(env::get);
    }
}
