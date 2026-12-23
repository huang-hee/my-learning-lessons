package com.mll.agentcore.domain;

import com.fasterxml.jackson.databind.JsonNode;
import java.nio.charset.StandardCharsets;
import java.util.Map;

/** 和 Unicode 有关的几个判断。Java 的字符串和 JavaScript 一样是 UTF-16。 */
public final class Texts {

    private Texts() {}

    /** 按码点计长度，一个表情算 1；String.length() 会算成 2。 */
    public static int length(String text) {
        return text.codePointCount(0, text.length());
    }

    public static int utf8Bytes(String text) {
        return text.getBytes(StandardCharsets.UTF_8).length;
    }

    /** 有没有落单的代理项。它不是合法的文字，写进数据库会变成问号。 */
    public static boolean wellFormed(String text) {
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (!Character.isSurrogate(c)) {
                continue;
            }
            boolean paired = Character.isHighSurrogate(c)
                    && i + 1 < text.length()
                    && Character.isLowSurrogate(text.charAt(i + 1));
            if (!paired) {
                return false;
            }
            i++;
        }
        return true;
    }

    /** JSON 里的每个字符串（含字段名）是不是都是合法的文字。 */
    public static boolean wellFormed(JsonNode node) {
        if (node.isTextual()) {
            return wellFormed(node.textValue());
        }
        for (JsonNode child : node) {
            if (!wellFormed(child)) {
                return false;
            }
        }
        for (Map.Entry<String, JsonNode> field : node.properties()) {
            if (!wellFormed(field.getKey())) {
                return false;
            }
        }
        return true;
    }

    /** 把落单的代理项换成 U+FFFD。 */
    public static String repair(String text) {
        if (wellFormed(text)) {
            return text;
        }
        StringBuilder repaired = new StringBuilder(text.length());
        text.codePoints().forEach(codePoint -> repaired.appendCodePoint(
                codePoint >= Character.MIN_SURROGATE && codePoint <= Character.MAX_SURROGATE
                        ? 0xFFFD
                        : codePoint));
        return repaired.toString();
    }
}
