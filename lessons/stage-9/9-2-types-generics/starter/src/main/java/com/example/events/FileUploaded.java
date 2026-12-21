package com.example.events;
public record FileUploaded(String id, String path, long bytes) implements Event { }