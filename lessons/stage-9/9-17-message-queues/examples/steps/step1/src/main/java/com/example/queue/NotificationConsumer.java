package com.example.queue;

import java.util.*;

public final class NotificationConsumer {
  public List<String> drain(InMemoryQueue queue) {
    List<String> out = new ArrayList<>();
    queue.poll().ifPresent(m -> { if (queue.markProcessed(m.id())) out.add(m.body()); });
    return out;
  }
}
