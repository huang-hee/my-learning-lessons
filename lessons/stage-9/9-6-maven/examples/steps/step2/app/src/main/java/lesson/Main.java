package lesson;
public final class Main {
  public static void main(String[] args) {
    String name = args.length == 0 ? "maven" : args[0];
    System.out.println(Formatter.message(name));
  }
}
