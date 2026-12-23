package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

/** 自己写的测试放在这里，在练习目录运行 mvn test。判题用的是另一份测试。 */
class ImportTest {
    @Test
    void parseLineKeepsBarsInText() {
        Message message = SessionReader.parseLine("assistant|38|每晚 600 元 | 其他 400 元", 2);
        assertEquals(new Message("assistant", 38, "每晚 600 元 | 其他 400 元"), message);
    }
}
