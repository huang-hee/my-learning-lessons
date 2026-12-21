package com.example.events;
public record UserSignedUp(String id, String email) implements Event { }