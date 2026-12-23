package com.mll.agentcore.domain;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.OptionalLong;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class TextsTest {

    @Test
    @DisplayName("长度按码点算，一个表情是 1")
    void length() {
        assertThat("😀好".length()).isEqualTo(3);
        assertThat(Texts.length("😀好")).isEqualTo(2);
    }

    @Test
    @DisplayName("落单的代理项：嵌套的值和字段名里都能查出来，能换成 U+FFFD")
    void surrogates() throws Exception {
        ObjectMapper mapper = new ObjectMapper();
        assertThat(Texts.wellFormed(mapper.readTree("{\"a\":[\"\\ud83d\\ude00\"]}"))).isTrue();
        assertThat(Texts.wellFormed(mapper.readTree("{\"a\":[\"\\ud83d\"]}"))).isFalse();
        assertThat(Texts.wellFormed(mapper.readTree("{\"\\ude00\":1}"))).isFalse();
        assertThat(Texts.repair("😀\ud83dx")).isEqualTo("😀\uFFFDx");
    }

    @Test
    @DisplayName("只含数字才算数，超出范围和位数很多都不报错")
    void numbers() {
        assertThat(Numbers.parse("007", 0, 7)).isEqualTo(OptionalLong.of(7));
        for (String text : new String[] {"8", "+5", "-1", "", "５", "1.0", "9".repeat(100)}) {
            assertThat(Numbers.parse(text, 0, 7)).as(text).isEmpty();
        }
    }
}
