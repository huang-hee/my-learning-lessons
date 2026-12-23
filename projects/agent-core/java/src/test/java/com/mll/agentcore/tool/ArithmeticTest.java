package com.mll.agentcore.tool;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

class ArithmeticTest {

    @DisplayName("优先级、结合方向、括号、正负号、小数")
    @ParameterizedTest(name = "{0} = {1}")
    @CsvSource({
        "1 + 2, 3",
        "2+3*4, 14",
        "(2+3)*4, 20",
        "8-3-2, 3",
        "8/4/2, 1",
        "-(-3)+ +2, 5",
        "2*-3, -6",
        ".5 + 1., 1.5",
        "0.1+0.2, 0.30000000000000004"
    })
    void evaluates(String expression, double expected) {
        assertThat(Arithmetic.evaluate(expression)).isEqualTo(expected);
    }

    @DisplayName("写错的表达式要报错，不能只算前半段")
    @ParameterizedTest(name = "「{0}」")
    @ValueSource(strings = {"1 2", "1+", "(1", "1)", "*2", ".", "1..2", "()", " "})
    void rejects(String expression) {
        assertThatThrownBy(() -> Arithmetic.evaluate(expression)).isInstanceOf(ToolException.class);
    }

    @DisplayName("得不到有限数值")
    @ParameterizedTest(name = "{0}")
    @ValueSource(strings = {"1/0", "0/0", "1/(2-2)"})
    void rejectsInfinite(String expression) {
        assertThatThrownBy(() -> Arithmetic.evaluate(expression)).isInstanceOf(ToolException.class);
    }
}
