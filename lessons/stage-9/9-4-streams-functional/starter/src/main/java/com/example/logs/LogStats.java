package com.example.logs;
import java.util.*; import java.util.function.Function; import java.util.stream.Collectors;
public final class LogStats {
 public Map<String,Long> countByLevel(List<LogEntry> entries){return Map.of();}
 public List<String> slowPaths(List<LogEntry> entries,long threshold){return List.of();}
 public Optional<LogEntry> firstError(List<LogEntry> entries){return Optional.empty();}
 public Map<String,Double> averageLatency(List<LogEntry> entries){return Map.of();}
}