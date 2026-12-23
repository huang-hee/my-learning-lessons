package com.mll.agentcore.config;

import com.mll.agentcore.domain.Numbers;
import java.net.URI;
import java.net.URISyntaxException;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.function.UnaryOperator;

/** 全部配置。只在启动时读一次，之后不再变化。 */
public record Settings(
        String host,
        int port,
        List<String> apiKeys,
        Path dbPath,
        Duration heartbeat,
        Duration toolTimeout,
        Set<String> corsOrigins,
        Llm llm) {

    public record Llm(String baseUrl, String apiKey, String model, Duration timeout) {}

    private static final long MAX_MILLIS = Integer.MAX_VALUE;

    // region 读取配置
    /**
     * 变量名就是规格里的环境变量名，格式不对时启动失败，并指出是哪一个。
     * 没用 @ConfigurationProperties：它的转换比规格宽，PORT=+4020、0xFB4 都能当成整数。
     */
    public static Settings read(UnaryOperator<String> env) {
        List<String> apiKeys = splitList(env.apply("API_KEYS"));
        if (apiKeys.isEmpty()) {
            throw new StartupException("缺少 API_KEYS",
                    "用逗号分隔的密钥列表，如 API_KEYS=dev-key-1,dev-key-2");
        }
        return new Settings(
                // 默认只监听本机，不把带密钥的服务暴露到局域网；在容器里运行时设为 0.0.0.0
                text(env, "HOST", "127.0.0.1"),
                (int) integer(env, "PORT", 4020, 0, 65_535),
                apiKeys,
                Path.of(text(env, "DB_PATH", "data/agent-core.db")),
                millis(env, "HEARTBEAT_MS", 15_000),
                millis(env, "TOOL_TIMEOUT_MS", 10_000),
                Set.copyOf(splitList(env.apply("CORS_ORIGINS"))),
                new Llm(
                        httpUrl(env, "LLM_BASE_URL", "http://127.0.0.1:4010/v1"),
                        text(env, "LLM_API_KEY", ""),
                        text(env, "LLM_MODEL", "mock"),
                        millis(env, "LLM_TIMEOUT_MS", 30_000)));
    }
    // endregion 读取配置

    private static String text(UnaryOperator<String> env, String name, String fallback) {
        String value = env.apply(name);
        return value == null || value.isEmpty() ? fallback : value;
    }

    /** 每项去掉首尾空白、忽略空项，「a, b,」和「a,b」是一样的。 */
    private static List<String> splitList(String value) {
        if (value == null) {
            return List.of();
        }
        return Arrays.stream(value.split(",")).map(String::strip).filter(s -> !s.isEmpty()).toList();
    }

    private static Duration millis(UnaryOperator<String> env, String name, long fallback) {
        return Duration.ofMillis(integer(env, name, fallback, 1, MAX_MILLIS));
    }

    private static long integer(
            UnaryOperator<String> env, String name, long fallback, long min, long max) {
        String raw = env.apply(name);
        if (raw == null || raw.isEmpty()) {
            return fallback;
        }
        return Numbers.parse(raw, min, max).orElseThrow(() -> new StartupException(
                name + " 的值「" + raw + "」不合法",
                name + " 必须是 " + min + "～" + max + " 之间的整数，只含数字"));
    }

    private static String httpUrl(UnaryOperator<String> env, String name, String fallback) {
        String raw = text(env, name, fallback);
        try {
            URI uri = new URI(raw);
            if (uri.getHost() != null
                    && ("http".equalsIgnoreCase(uri.getScheme())
                            || "https".equalsIgnoreCase(uri.getScheme()))) {
                return raw.replaceAll("/+$", "");
            }
        } catch (URISyntaxException e) {
            // 和协议不对一样处理
        }
        throw new StartupException(name + " 的值「" + raw + "」不合法",
                name + " 必须是 http 或 https 地址，如 http://127.0.0.1:4010/v1");
    }
}
