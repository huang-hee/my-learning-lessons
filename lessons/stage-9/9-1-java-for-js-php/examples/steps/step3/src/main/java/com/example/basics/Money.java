package com.example.basics;

import java.util.Objects;

public final class Money {
    private final long cents;
    public Money(long cents) {
        if (cents < 0) throw new IllegalArgumentException("cents must be non-negative");
        this.cents = cents;
    }
    public long cents() { return cents; }
    public Money add(Money other) { return new Money(cents + Objects.requireNonNull(other).cents); }
    @Override public boolean equals(Object o) { return o instanceof Money m && cents == m.cents; }
    @Override public int hashCode() { return Long.hashCode(cents); }
}