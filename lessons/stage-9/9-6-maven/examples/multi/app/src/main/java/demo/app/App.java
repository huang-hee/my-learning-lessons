package demo.app;

import demo.greeting.Greeting;

public final class App {
    private App() {}

    public static void main(String[] args) {
        System.out.println(Greeting.of("多模块"));
    }
}
