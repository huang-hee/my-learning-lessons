package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertFalse;

import org.junit.jupiter.api.Test;

/** 自己写的测试放在这里，在练习目录运行 mvn test。判题用的是另一份测试。 */
class AppTest {
    @Test
    void greetIsNotEmpty() {
        assertFalse(App.greet("小明").isEmpty());
    }
}
