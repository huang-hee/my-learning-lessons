package com.example.basics;

public final class Greeter {
    public String greet(String name) {
        String safeName = name == null || name.isBlank() ? "friend" : name.trim();
        return "Hello, " + safeName + "!";
    }
}