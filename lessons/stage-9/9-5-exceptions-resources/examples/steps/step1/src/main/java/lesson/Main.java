package lesson;

import java.io.IOException;
import java.io.Reader;
import java.io.StringReader;

public final class Main {
  public static final class TaskException extends Exception {
    public TaskException(String message, Throwable cause) { super(message, cause); }
  }

  static String readFirstLine(Reader source) throws TaskException {
    try (Reader reader = source) {
      StringBuilder result = new StringBuilder();
      int ch;
      while ((ch = reader.read()) != -1 && ch != '\n') result.append((char) ch);
      return result.toString();
    } catch (IOException error) {
      return "读取失败";
    }
  }

  static String run(boolean fail) {
    try {
      readFirstLine(new StringReader(fail ? "" : "ready\nnext"));
      return fail ? "unexpected" : "wrong";
    } catch (TaskException error) {
      return error.getMessage();
    }
  }

  public static void main(String[] args) {
    System.out.println("成功：" + run(false));
    System.out.println("空输入：'" + run(true) + "'");
  }
}
