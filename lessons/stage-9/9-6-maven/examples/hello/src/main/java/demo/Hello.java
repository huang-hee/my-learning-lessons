package demo;

public final class Hello {
    private Hello() {}

    static String greet(String name) {
        return "你好，" + name;
    }

    public static void main(String[] args) {
        System.out.println(greet("Maven"));
    }
}
