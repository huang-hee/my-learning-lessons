package com.example.logs;
public record LogEntry(String level,String path,long latencyMs) { }