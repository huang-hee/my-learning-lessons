package com.example;

import java.util.LinkedHashMap;
import java.util.Map;

public class App {
  interface Clock { String now(); }

  static final class FixedClock implements Clock {
    private final String value;
    FixedClock(String value) { this.value = value; }
    public String now() { return value; }
  }

  interface CloseableBean { void close(); }

  static final class Container implements AutoCloseable {
    private final Map<Class<?>, Object> beans = new LinkedHashMap<>();
    <T> void register(Class<T> type, T bean) { beans.put(type, bean); }
    <T> T get(Class<T> type) {
      Object bean = beans.get(type);
      if (bean == null) throw new IllegalArgumentException("没有注册 " + type.getSimpleName());
      return type.cast(bean);
    }
    public void close() {
      var values = beans.values().stream().toList();
      for (int i = values.size() - 1; i >= 0; i--) {
        if (values.get(i) instanceof CloseableBean bean) bean.close();
      }
    }
  }

  static final class Audit implements CloseableBean {
    boolean closed;
    public void close() { closed = true; }
  }

  static final class Service {
    final Clock clock;
    final Audit audit;
    Service(Clock clock, Audit audit) { this.clock = clock; this.audit = audit; }
    String greet() { return "at " + clock.now(); }
  }

  static String runOnce() {
    try (Container container = new Container()) {
      container.register(Clock.class, new FixedClock("2026-01-01"));
      var audit = new Audit();
      container.register(Audit.class, audit);
      return new Service(container.get(Clock.class), container.get(Audit.class)).greet();
    }
  }

  public static void main(String[] args) { System.out.println(runOnce()); }
}
