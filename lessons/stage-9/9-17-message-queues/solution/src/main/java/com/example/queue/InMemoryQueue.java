package com.example.queue;

import java.util.*;

public final class InMemoryQueue {
  private final Deque<Message> pending = new ArrayDeque<>();
  private final Set<String> seen = new HashSet<>();
  private final Set<String> inFlight = new HashSet<>();
  public synchronized void publish(Message message) { pending.addLast(Objects.requireNonNull(message)); }
  public synchronized Optional<Message> poll() { return Optional.ofNullable(pending.pollFirst()); }
  public synchronized void requeue(Message message) { pending.addFirst(Objects.requireNonNull(message)); }
  public synchronized boolean markProcessed(String id) { return id != null && !id.isBlank() && seen.add(id); }
  public synchronized boolean beginProcessing(String id) {
    return id != null && !id.isBlank() && !seen.contains(id) && inFlight.add(id);
  }
  public synchronized void completeProcessing(String id) { inFlight.remove(id); seen.add(id); }
  public synchronized void failProcessing(String id) { inFlight.remove(id); }
  public synchronized boolean isProcessed(String id) { return id != null && seen.contains(id); }
  public synchronized boolean isInFlight(String id) { return id != null && inFlight.contains(id); }
  public synchronized int size() { return pending.size(); }
  public record Message(String id, String body) {}
}
