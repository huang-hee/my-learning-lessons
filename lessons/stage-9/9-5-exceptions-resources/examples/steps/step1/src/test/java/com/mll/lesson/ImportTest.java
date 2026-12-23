package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertThrows;

import org.junit.jupiter.api.Test;

/** 自己写的测试放在这里，在练习目录运行 mvn test。判题用的是另一份测试。 */
class ImportTest {
    // region test-parse
    @Test
    void parseLineKeepsBarsInText() {
        Message message = SessionReader.parseLine("assistant|38|每晚 600 元 | 其他 400 元", 2);
        assertEquals(new Message("assistant", 38, "每晚 600 元 | 其他 400 元"), message);
    }
    // endregion test-parse

    // region test-cause
    @Test
    void badTokenCountKeepsTheCause() {
        AgentException thrown =
                assertThrows(AgentException.class, () -> SessionReader.parseLine("user|三十|你好", 7));
        assertEquals(ErrorCode.SESSION_CORRUPTED, thrown.code());
        assertInstanceOf(NumberFormatException.class, thrown.getCause());
    }
    // endregion test-cause
}
