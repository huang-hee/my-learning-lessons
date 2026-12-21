package com.example.basics;

public final class TextTools {
  private TextTools() {}
  public static String capitalize(String input) {
    if (input == null || input.isEmpty()) return input;
    return Character.toUpperCase(input.charAt(0)) + input.substring(1);
  }
  public static String slug(String input) { return input; }
}
