package demo.greeting;

public final class Greeting {
    private Greeting() {}

    public static String of(String name) {
        return "你好，" + name;
    }
}
