package com.example.queue;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.function.Function;

public final class NotificationConsumer {
  /** 每次调用最多取一条。失败消息回到队头，由下一次调用重试。 */
  public List<String> drain(InMemoryQueue queue) {
    return drain(queue, ignored -> true);
  }

  public List<String> drain(
      InMemoryQueue queue, Function<InMemoryQueue.Message, Boolean> handler) {
    Objects.requireNonNull(queue);
    Objects.requireNonNull(handler);
    List<String> out = new ArrayList<>();
    Optional<InMemoryQueue.Message> next = queue.poll();
    if (next.isEmpty()) return out;

    InMemoryQueue.Message message = next.get();
    if (!queue.beginProcessing(message.id())) {
      if (!queue.isProcessed(message.id())) queue.requeue(message);
      return out;
    }

    try {
      boolean succeeded = Boolean.TRUE.equals(handler.apply(message));
      if (!succeeded) {
        queue.failProcessing(message.id());
        queue.requeue(message);
        return out;
      }
      queue.completeProcessing(message.id());
      out.add(message.body());
      return out;
    } catch (Throwable failure) {
      queue.failProcessing(message.id());
      queue.requeue(message);
      throw failure;
    }
  }
}
