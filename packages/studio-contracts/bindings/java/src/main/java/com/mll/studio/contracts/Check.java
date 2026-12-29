package com.mll.studio.contracts;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.BiConsumer;
import java.util.regex.Pattern;

/** record 的构造函数用来查约束。没有写的可选字段是 null，除了 required 都跳过它。 */
final class Check {

    static final long MAX_INTEGER = (1L << 53) - 1;

    private Check() {
    }

    static void that(boolean ok, String reason) {
        if (!ok) {
            throw new IllegalArgumentException(reason);
        }
    }

    static void required(String field, Object value) {
        that(value != null, "缺少 " + field);
    }

    static void range(String field, Long value, long low, long high) {
        that(value == null || (value >= low && value <= high),
                field + " 是 " + value + "，要在 " + low + "～" + high + " 之内");
    }

    static void integer(String field, Long value) {
        range(field, value, -MAX_INTEGER, MAX_INTEGER);
    }

    static void count(String field, Long value) {
        range(field, value, 0, MAX_INTEGER);
    }

    /** 从 1 起的整数：版本号、第几次尝试、第几代。 */
    static void version(String field, Long value) {
        range(field, value, 1, MAX_INTEGER);
    }

    static void format(String field, String value, Format format) {
        that(value == null || format.matches(value), field + " 的格式不对：" + value);
    }

    static void format(String field, String value, Pattern pattern) {
        that(value == null || pattern.matcher(value).matches(), field + " 的格式不对：" + value);
    }

    /** 长度按码点算。 */
    static void length(String field, String value, int low, int high) {
        if (value != null) {
            int length = value.codePointCount(0, value.length());
            that(length >= low && length <= high,
                    field + " 有 " + length + " 个字符，要 " + low + "～" + high + " 个");
        }
    }

    static void notEmpty(String field, String value) {
        that(value == null || !value.isEmpty(), field + " 不能是空的");
    }

    /** 只在成立时才写的标记，不会写成 false。 */
    static void yes(String field, Boolean value) {
        that(value == null || value, field + " 只能是 true，不成立就不写");
    }

    static void size(String field, Collection<?> value, int low, int high) {
        that(value == null || (value.size() >= low && value.size() <= high),
                field + " 要有 " + low + "～" + high + " 项");
    }

    static void unique(String field, List<?> value) {
        that(value == null || new HashSet<>(value).size() == value.size(), field + " 里有重复的项");
    }

    static void each(String field, List<String> value, Format format) {
        if (value != null) {
            value.forEach(item -> format(field, item, format));
        }
    }

    static <V> void entries(Map<String, V> value, BiConsumer<String, V> check) {
        if (value != null) {
            value.forEach(check);
        }
    }

    /** 恰好写了一个。 */
    static void exactlyOne(String fields, Object... values) {
        that(present(values) == 1, fields + " 要恰好写一个");
    }

    static void atMostOne(String fields, Object... values) {
        that(present(values) <= 1, fields + " 至多写一个");
    }

    private static int present(Object... values) {
        int count = 0;
        for (Object value : values) {
            count += value == null ? 0 : 1;
        }
        return count;
    }

    /** 资产正文里的任意 JSON：数字只能是整数。 */
    static void literal(String field, JsonNode value) {
        if (value == null) {
            return;
        }
        if (value.isNumber()) {
            that(value.isIntegralNumber() && value.canConvertToLong(), field + " 里有不是整数或超出范围的数字：" + value);
            integer(field, value.longValue());
        }
        value.forEach(item -> literal(field, item));
    }

    /** 改不了的一份，里面不能有 null。 */
    static <T> List<T> copy(String field, List<T> value) {
        if (value == null) {
            return null;
        }
        that(value.stream().noneMatch(Objects::isNull), field + " 里不能有 null");
        return Collections.unmodifiableList(new ArrayList<>(value));
    }

    static <V> Map<String, V> copy(String field, Map<String, V> value) {
        if (value == null) {
            return null;
        }
        that(value.values().stream().noneMatch(Objects::isNull), field + " 里不能有 null");
        return Collections.unmodifiableMap(new LinkedHashMap<>(value));
    }
}
