package com.example.basics;

public final class Money {
  private final long cents;
  public Money(long cents) { this.cents = cents; }
  public long cents() { return cents; }
  public Money add(Money other) { return new Money(cents + other.cents); }
  @Override public boolean equals(Object o) { return o instanceof Money m && cents == m.cents; }
  @Override public int hashCode() { return Long.hashCode(cents); }
}
