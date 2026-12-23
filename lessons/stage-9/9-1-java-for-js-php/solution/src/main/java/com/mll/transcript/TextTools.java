package com.mll.transcript;

import java.util.Locale;

/** 处理文字的工具。只有静态方法，不需要创建对象。 */
public final class TextTools {
    private TextTools() {}

    // region slug
    /** 把标题变成可以放进网址的短名：小写，空白和标点换成连字符。 */
    public static String slug(String title) {
        if (title == null) return "";
        return title.toLowerCase(Locale.ROOT)
                .replaceAll("[^\\p{L}\\p{N}]+", "-")
                .replaceAll("^-|-$", "");
    }
    // endregion slug

    // region preview
    /** 列表里的一行预览：换行压成空格，最多留 max 个字符。 */
    public static String preview(String text, int max) {
        if (text == null) return "";
        String line = text.replaceAll("(?U)\\s+", " ").strip();
        if (line.codePointCount(0, line.length()) <= max) return line;
        return line.substring(0, line.offsetByCodePoints(0, max)) + "…";
    }
    // endregion preview
}
