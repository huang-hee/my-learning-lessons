package com.mll.agentcore.tool;

import com.fasterxml.jackson.databind.JsonNode;
import com.mll.agentcore.Todo;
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
        // TODO 第 5 步：返回 {"value": 数}。整数要写成 3，不能写成 3.0。
        throw Todo.unfinished(5, "Calculator.execute");
    }

    // endregion 计算结果
}
