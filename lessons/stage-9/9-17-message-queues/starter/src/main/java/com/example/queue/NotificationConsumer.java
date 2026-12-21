package com.example.queue;

import java.util.*;
public final class NotificationConsumer {
  public List<String> drain(InMemoryQueue queue) { return queue.poll().stream().map(InMemoryQueue.Message::body).toList(); }
}
