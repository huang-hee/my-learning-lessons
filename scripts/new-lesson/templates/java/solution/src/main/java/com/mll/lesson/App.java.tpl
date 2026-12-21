package com.mll.lesson;

public final class App {
    private App() {}

    public static String greet(String name) {
        return "你好，" + name;
    }

    public static void main(String[] args) {
        System.out.println(greet("Java"));
    }
}
