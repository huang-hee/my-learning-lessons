package com.example.queue;
import org.junit.jupiter.api.*; import static org.junit.jupiter.api.Assertions.*;
class QueueTest { @Test @DisplayName("按发布顺序取出") void order(){var q=new InMemoryQueue(); q.publish(new InMemoryQueue.Message("1","a"));q.publish(new InMemoryQueue.Message("2","b"));assertEquals("a",q.poll().orElseThrow().body());} @Test @DisplayName("同一 id 只处理一次") void dedup(){var q=new InMemoryQueue();assertTrue(q.markProcessed("x"));assertFalse(q.markProcessed("x"));} @Test @DisplayName("空队列返回空") void empty(){assertTrue(new InMemoryQueue().poll().isEmpty());} }
