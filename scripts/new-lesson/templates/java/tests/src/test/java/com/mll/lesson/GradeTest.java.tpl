package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

class GradeTest {
    @Test
    void greetReturnsName() {
        assertEquals("你好，小明", App.greet("小明"));
    }
}
