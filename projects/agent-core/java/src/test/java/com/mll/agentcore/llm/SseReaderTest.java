package com.mll.agentcore.llm;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class SseReaderTest {

    @DisplayName("三种行结束符都认，切在任意字节也不影响")
    @ParameterizedTest
    @ValueSource(strings = {"\\n", "\\r\\n", "\\r"})
    void lineEndings(String escaped) throws IOException {
        String eol = escaped.translateEscapes();
        String stream = String.join(eol,
                ": 注释", "event: x", "data: 你好", "", "data:第一行", "data: 第二行", "", "data: 半条", "");
        assertThat(readAll(oneByteAtATime(stream))).containsExactly("你好", "第一行\n第二行");
    }

    @Test
    @DisplayName("用 CR 分行时，读到空行马上交出消息，不等下一个字节")
    void doesNotWaitAfterCarriageReturn() throws IOException {
        InputStream failsAtEnd = new InputStream() {
            private final byte[] bytes = "data: 1\r\r".getBytes(StandardCharsets.UTF_8);
            private int position;

            @Override
            public int read() throws IOException {
                if (position == bytes.length) {
                    throw new IOException("多读了一个字节");
                }
                return bytes[position++];
            }

            @Override
            public int read(byte[] target, int offset, int length) throws IOException {
                target[offset] = (byte) read();
                return 1;
            }
        };
        assertThat(new SseReader(failsAtEnd).next()).isEqualTo("1");
    }

    @Test
    @DisplayName("单个事件超过 1 MiB 时报 llm_error，写成一行或很多行都一样")
    void limitsEventSize() {
        String line = "data: " + "x".repeat(700_000) + "\n";
        for (String stream : List.of("data: " + "x".repeat(1_100_000), line + line)) {
            assertThatThrownBy(() -> readAll(new ByteArrayInputStream(stream.getBytes())))
                    .isInstanceOfSatisfying(ModelException.class,
                            e -> assertThat(e.error().code()).isEqualTo("llm_error"));
        }
    }

    private static List<String> readAll(InputStream in) throws IOException {
        SseReader reader = new SseReader(in);
        List<String> all = new ArrayList<>();
        for (String data = reader.next(); data != null; data = reader.next()) {
            all.add(data);
        }
        return all;
    }

    private static InputStream oneByteAtATime(String text) {
        return new ByteArrayInputStream(text.getBytes(StandardCharsets.UTF_8)) {
            @Override
            public synchronized int read(byte[] target, int offset, int length) {
                return super.read(target, offset, Math.min(length, 1));
            }
        };
    }
}
