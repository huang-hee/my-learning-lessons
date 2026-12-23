package com.mll.transcript;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.Optional;
import org.junit.jupiter.api.Test;

/** 自己写的测试放在这里，在练习目录运行 mvn test。判题用的是另一份测试。 */
class TranscriptTest {
    @Test
    void slugJoinsWordsWithHyphen() {
        assertEquals("travel-policy", TextTools.slug("Travel Policy"));
    }

    // region test-preview
    @Test
    void previewKeepsEmojiWhole() {
        assertEquals("好的👍…", TextTools.preview("好的👍谢谢", 3));
        assertEquals("好的👍", TextTools.preview("好的👍", 3));
    }
    // endregion test-preview

    // region test-money
    @Test
    void moneyIsAValue() {
        Money a = new Money(250);
        Money sum = a.plus(new Money(75));
        assertEquals(250, a.cents());
        assertEquals(new Money(325), sum);
        assertNotEquals(new Money(326), sum);
        assertEquals("3.25 元", sum.toString());
    }

    @Test
    void moneyRejectsNegative() {
        assertThrows(IllegalArgumentException.class, () -> new Money(-1));
    }
    // endregion test-money

    // region test-message
    @Test
    void roleParsesModelOutput() {
        assertEquals(Optional.of(Role.ASSISTANT), Role.parse(" Assistant "));
        assertEquals(Optional.empty(), Role.parse("bot"));
    }

    @Test
    void messageFillsMissingCost() {
        assertEquals(Money.ZERO, new Message(1L, Role.USER, "你好", null).cost());
        assertThrows(NullPointerException.class, () -> new Message(1L, null, "你好", null));
    }
    // endregion test-message
}
