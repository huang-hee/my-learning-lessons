package com.mll.agentcore.tool;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Component;

@Component
public class Calculator implements Tool {

    private static final String SCHEMA = """
            {
              "description": "四则运算，自动执行",
              "type": "object",
              "required": ["expression"],
              "properties": {
                "expression": {
                  "description": "只含数字、小数点、+ - * /、括号和空格",
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 200,
                  "pattern": "^[0-9+\\\\-*/(). ]+$"
                }
              },
              "additionalProperties": false
            }
            """;

    /** 2 的 53 次方。double 能精确表示绝对值不超过它的每个整数。 */
    private static final double MAX_EXACT_INTEGER = 9_007_199_254_740_992.0;

    @Override
    public String name() {
        return "calculator";
    }

    @Override
    public String description() {
        return "计算只含数字、小数点、+ - * /、括号的四则运算表达式";
    }

    @Override
    public String parameters() {
        return SCHEMA;
    }

    @Override
    public boolean needsApproval() {
        return false;
    }

    @Override
    public List<String> invalidFields(JsonNode arguments) {
        List<String> invalid = Arguments.unknownFields(arguments, Set.of("expression"));
        JsonNode expression = arguments.get("expression");
        if (!Arguments.isText(expression, 200)
                || !expression.textValue().matches("[0-9+\\-*/(). ]+")) {
            invalid.add("expression");
        }
        return invalid;
    }

    // region 计算结果
    @Override
    public ToolResult execute(JsonNode arguments, ToolContext context) {
        double value = Arithmetic.evaluate(arguments.get("expression").textValue());
        return new ToolResult(Map.of("value", number(value)));
    }

    /** 整数写成 3 而不是 3.0：Java 的 double 总带小数部分，转成 long 就不带了，-0.0 也变成 0。 */
    private static Number number(double value) {
        boolean integer = value == Math.rint(value) && Math.abs(value) <= MAX_EXACT_INTEGER;
        // 不能写成 integer ? (long) value : value：两边类型不同时，long 会被转回 double
        if (integer) {
            return (long) value;
        }
        return value;
    }
    // endregion 计算结果
}
