package lesson;
public final class Formatter {
  private Formatter() {}
  public static String message(String name) {
    return "hello, " + name.trim();
  }
}
