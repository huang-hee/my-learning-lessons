package com.example.queue;

import java.util.*;

public final class InMemoryQueue {
  private final Deque<Message> pending = new ArrayDeque<>();
  private final Set<String> seen = new HashSet<>();
  public synchronized void publish(Message message) { pending.addLast(Objects.requireNonNull(message)); }
  public synchronized Optional<Message> poll() { return Optional.ofNullable(pending.pollFirst()); }
  public synchronized void requeue(Message message) { pending.addFirst(Objects.requireNonNull(message)); }
  public synchronized boolean markProcessed(String id) { return seen.add(id); }
  public synchronized int size() { return pending.size(); }
  public record Message(String id, String body) {}
}
