package com.example.basics;

import java.util.Objects;

public final class Money {
    private final long cents;
    public Money(long cents) {

        this.cents = cents;
    }
    public long cents() { return 0; }
    public Money add(Money other) { return new Money(0); }
    @Override public boolean equals(Object o) { return o instanceof Money m && cents == m.cents; }
    @Override public int hashCode() { return Long.hashCode(cents); }
}
