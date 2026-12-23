package com.mll.agentcore.llm;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.mll.agentcore.config.Settings;
import com.mll.agentcore.domain.Texts;
import com.mll.agentcore.store.Json;
import com.mll.agentcore.tool.ToolRegistry;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Consumer;
import org.springframework.stereotype.Component;

/** 请求兼容 OpenAI Chat Completions 的模型服务。 */
@Component
public class ChatClient {

    private record Request(
            String model,
            List<ChatMessage> messages,
            List<ToolRegistry.Definition> tools,
            boolean stream,
            StreamOptions streamOptions) {}

    private record StreamOptions(boolean includeUsage) {}

    private final HttpClient http;
    private final Settings.Llm llm;
    private final ToolRegistry tools;
    private final Json json;

    public ChatClient(HttpClient http, Settings settings, ToolRegistry tools, Json json) {
        this.http = http;
        this.llm = settings.llm();
        this.tools = tools;
        this.json = json;
    }

    // region 流式读取
    /**
     * 发起一次流式请求，边收边把文字交给 onText，读完返回整段回复。
     *
     * <p>当前线程会一直阻塞到读完。中断它就能中止请求：send 和 read 都会立即抛异常，
     * try-with-resources 关闭响应体，连接随之断开，模型服务不会继续生成。
     *
     * <p>网络出错是 IOException，这里换成 ModelException；onText 出错（如写库失败）是
     * RuntimeException，原样往外抛，不会被当成模型的错误。
     */
    public ModelReply stream(List<ChatMessage> messages, Consumer<String> onText)
            throws InterruptedException {
        HttpResponse<InputStream> response = send(messages);
        try (InputStream body = response.body()) {
            checkHead(response);
            return readReply(new SseReader(body), onText);
        } catch (IOException e) {
            throw new ModelException("llm_stream_interrupted", "与模型服务的连接中断：" + e, e);
        }
    }

    private ModelReply readReply(SseReader events, Consumer<String> onText) throws IOException {
        ReplyAccumulator reply = new ReplyAccumulator();
        for (String data = events.next(); data != null; data = events.next()) {
            boolean done = data.equals("[DONE]");
            String text = done ? reply.finish() : reply.add(parseChunk(data));
            if (!text.isEmpty()) {
                onText.accept(text);
            }
            if (done) {
                return reply.reply();
            }
        }
        // 流正常结束却没有收到 [DONE]：回复可能不完整，不能当作成功
        throw new ModelException("llm_stream_interrupted", "模型的流在 [DONE] 之前结束");
    }
    // endregion 流式读取

    // region 发出请求
    private HttpResponse<InputStream> send(List<ChatMessage> messages) throws InterruptedException {
        HttpRequest.Builder request = HttpRequest.newBuilder(
                        URI.create(llm.baseUrl() + "/chat/completions"))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json.write(new Request(
                        llm.model(), messages, tools.definitions(), true, new StreamOptions(true)))));
        if (!llm.apiKey().isEmpty()) {
            request.header("Authorization", "Bearer " + llm.apiKey());
        }
        try {
            // ofInputStream：收到响应头就返回，响应体边到边读
            return http.send(request.build(), HttpResponse.BodyHandlers.ofInputStream());
        } catch (IOException e) {
            throw new ModelException("llm_error", "无法连接模型服务：" + e, e);
        }
    }
    // endregion 发出请求

    private static void checkHead(HttpResponse<InputStream> response) {
        int status = response.statusCode();
        if (status == 429) {
            // 只认秒数，不换算日期格式的 Retry-After
            Map<String, Object> details = response.headers().firstValue("Retry-After")
                    .filter(value -> value.matches("[0-9]{1,9}"))
                    .<Map<String, Object>>map(v -> Map.of("retry_after", Integer.valueOf(v)))
                    .orElse(null);
            throw new ModelException("llm_rate_limited", "模型服务限流", details, null);
        }
        if (status < 200 || status > 299) {
            throw new ModelException("llm_error", "模型服务返回 " + status);
        }
        // 200 但返回网页或 JSON：多半是地址填错，或中间的网关返回了错误页
        String type = response.headers().firstValue("Content-Type").orElse("没有类型");
        if (!type.toLowerCase(Locale.ROOT).matches("text/event-stream\\s*(;.*)?")) {
            throw new ModelException("llm_error", "模型服务返回的不是事件流：" + type);
        }
    }

    private JsonNode parseChunk(String data) {
        JsonNode chunk;
        try {
            chunk = json.parse(data);
        } catch (JsonProcessingException e) {
            throw new ModelException("llm_error", "模型返回的分片不是合法 JSON", e);
        }
        if (!chunk.isObject()) {
            throw new ModelException("llm_error", "模型返回的分片不是 JSON 对象");
        }
        // 开始输出之后才出错时，状态码早就发出去了，错误只能放在流里
        if (chunk.path("error").isObject()) {
            String reason = chunk.path("error").path("message").asText("没有说明");
            throw new ModelException("llm_error", "模型在输出途中报错：" + Texts.repair(reason));
        }
        JsonNode choices = chunk.path("choices");
        if (!choices.isMissingNode() && !choices.isNull() && !choices.isArray()) {
            throw new ModelException("llm_error", "模型返回的分片里 choices 不是数组");
        }
        return chunk;
    }
}
