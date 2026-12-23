package com.mll.agentcore.tool;

import com.fasterxml.jackson.databind.JsonNode;
import com.mll.agentcore.domain.Texts;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/** 校验工具参数时共用的检查，规则来自各工具的 Schema。 */
final class Arguments {

    private Arguments() {}

    /** Schema 里写了 additionalProperties: false，多出来的字段也算不合法。 */
    static List<String> unknownFields(JsonNode arguments, Set<String> known) {
        List<String> unknown = new ArrayList<>();
        arguments.fieldNames().forEachRemaining(name -> {
            if (!known.contains(name)) {
                unknown.add(name);
            }
        });
        return unknown;
    }

    /** 是字符串，并且码点数在 1～max 之间。 */
    static boolean isText(JsonNode value, int max) {
        if (value == null || !value.isTextual()) {
            return false;
        }
        int length = Texts.length(value.textValue());
        return length >= 1 && length <= max;
    }
}
