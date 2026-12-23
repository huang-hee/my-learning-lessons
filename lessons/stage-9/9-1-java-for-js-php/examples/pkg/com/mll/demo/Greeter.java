package com.mll.demo;

public class Greeter {
    public static String hello(String name) {
        return prefix() + name;
    }

    static String prefix() {
        return "你好，";
    }
}
