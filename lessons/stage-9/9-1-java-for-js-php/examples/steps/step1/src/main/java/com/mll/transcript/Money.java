package com.mll.transcript;

/** 金额，单位是分。创建之后不会再变。 */
public final class Money {
    public static final Money ZERO = new Money(0);

    public Money(long cents) {}

    public long cents() {
        return 0;
    }

    public Money plus(Money other) {
        return this;
    }
}
