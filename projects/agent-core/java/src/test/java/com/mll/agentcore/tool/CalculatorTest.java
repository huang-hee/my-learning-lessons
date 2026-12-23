package com.mll.agentcore.tool;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class CalculatorTest {

    private final ObjectMapper mapper = new ObjectMapper();

    @DisplayName("结果是整数时不带小数部分，负零写成 0")
    @ParameterizedTest(name = "{0} → {1}")
    @CsvSource({
        "1 + 2, 3",
        "6/4, 1.5",
        "0*-1, 0",
        "9007199254740992, 9007199254740992",
        "100000*100000*100000*100000, 1.0E20"
    })
    void writesNumbers(String expression, String json) throws Exception {
        var arguments = mapper.valueToTree(Map.of("expression", expression));
        var result = new Calculator().execute(arguments, null).value();
        assertThat(mapper.writeValueAsString(result)).isEqualTo("{\"value\":" + json + "}");
    }
}
