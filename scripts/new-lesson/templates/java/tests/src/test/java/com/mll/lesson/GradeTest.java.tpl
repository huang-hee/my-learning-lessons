package com.mll.lesson;

import mll.lessonkit.Grade;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class GradeTest {
    @Test
    @DisplayName("greet 返回带名字的问候")
    void greetReturnsName() {
        Grade.equal("greet(\"小明\") 没有返回带名字的问候", "你好，小明", App.greet("小明"));
        Grade.equal("换一个名字后，greet 的结果不对", "你好，Ada", App.greet("Ada"));
    }
}
