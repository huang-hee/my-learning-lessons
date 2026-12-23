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
}
