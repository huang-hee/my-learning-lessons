package com.example.basics;

import java.util.Locale;

public final class TextTools {
    private TextTools() {}
    public static String capitalize(String input) {
        if (input == null || input.isEmpty()) return input;
        return input.substring(0, 1).toUpperCase(Locale.ROOT) + input.substring(1);
    }
    public static String slug(String input) {
        return input.trim().toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "-").replaceAll("^-|-$", "");
    }
}