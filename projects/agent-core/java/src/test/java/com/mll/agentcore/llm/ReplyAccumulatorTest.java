package com.mll.agentcore.llm;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.mll.agentcore.llm.ModelReply.ModelToolCall;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class ReplyAccumulatorTest {

    private final ObjectMapper mapper = new ObjectMapper();
    private final ReplyAccumulator reply = new ReplyAccumulator();

    @Test
    @DisplayName("两个工具调用的分片交错到达，按 index 拼接；id 只在第一片出现")
    void interleavedToolCalls() throws Exception {
        delta("""
                {"tool_calls":[{"index":1,"id":"b","function":{"name":"slow_task","arguments":"{\\"sec"}}]}""");
        delta("""
                {"tool_calls":[{"index":0,"id":"a","function":{"name":"calculator","arguments":"{\\"exp"}}]}""");
        delta("""
                {"tool_calls":[{"index":1,"function":{"arguments":"onds\\":1}"}}]}""");
        delta("""
                {"tool_calls":[{"index":0,"function":{"arguments":"ression\\":\\"1\\"}"}}]}""");
        assertThat(reply.reply().toolCalls()).containsExactly(
                new ModelToolCall("a", "calculator", "{\"expression\":\"1\"}"),
                new ModelToolCall("b", "slow_task", "{\"seconds\":1}"));
    }

    @Test
    @DisplayName("一个表情切在两片里：留到下一片一起交出；等不到另一半时换成 U+FFFD")
    void splitSurrogates() throws Exception {
        assertThat(delta("{\"content\":\"好\\ud83d\"}")).isEqualTo("好");
        assertThat(delta("{\"content\":\"\\ude00吧\\ud83d\"}")).isEqualTo("😀吧");
        assertThat(reply.finish()).isEqualTo("\uFFFD");
        assertThat(reply.reply().content()).isEqualTo("好😀吧\uFFFD");
    }

    @Test
    @DisplayName("没有 choices、choices 为空或为 null 的分片跳过；因长度停下时记为 truncated")
    void ignoresOtherChunks() throws Exception {
        for (String chunk : new String[] {
            "{\"usage\":{}}", "{\"choices\":[]}", "{\"choices\":null}",
            "{\"choices\":[{\"delta\":{},\"finish_reason\":\"length\"}]}"
        }) {
            assertThat(reply.add(mapper.readTree(chunk))).isEmpty();
        }
        assertThat(reply.reply().content()).isEmpty();
        assertThat(reply.reply().truncated()).isTrue();
    }

    @Test
    @DisplayName("一次回复的文字和参数合计超过 4 MiB 时报 llm_error")
    void limitsReplySize() {
        String chunk = "{\"content\":\"" + "x".repeat(1_000_000) + "\"}";
        assertThatThrownBy(() -> {
            for (int i = 0; i < 5; i++) {
                delta(chunk);
            }
        }).isInstanceOf(ModelException.class).hasMessageContaining("4 MiB");
    }

    private String delta(String delta) throws Exception {
        JsonNode chunk = mapper.readTree("{\"choices\":[{\"index\":0,\"delta\":" + delta + "}]}");
        return reply.add(chunk);
    }
}
