package com.example.logs;
import java.util.*;
import java.util.stream.Collectors;
public final class LogStats {
 public Map<String,Long> countByLevel(List<LogEntry> entries){ return entries.stream().collect(Collectors.groupingBy(LogEntry::level, LinkedHashMap::new, Collectors.counting())); }
 public List<String> slowPaths(List<LogEntry> entries,long threshold){ return entries.stream().filter(e -> e.latencyMs() > threshold).map(LogEntry::path).distinct().toList(); }
 public Optional<LogEntry> firstError(List<LogEntry> entries){ return entries.stream().filter(e -> e.level().equals("ERROR")).findFirst(); }
 public Map<String,Double> averageLatency(List<LogEntry> entries){ return Map.of(); }
}
