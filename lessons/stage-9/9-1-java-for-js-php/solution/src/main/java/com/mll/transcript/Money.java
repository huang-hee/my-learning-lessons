package com.mll.transcript;

/** 金额，单位是分。创建之后不会再变。 */
public final class Money {
    public static final Money ZERO = new Money(0);

    // region state
    private final long cents;

    public Money(long cents) {
        if (cents < 0) throw new IllegalArgumentException("金额不能是负数：" + cents);
        this.cents = cents;
    }

    public long cents() {
        return cents;
    }

    public Money plus(Money other) {
        return new Money(Math.addExact(cents, other.cents));
    }
    // endregion state

    // region equality
    @Override
    public boolean equals(Object other) {
        return other instanceof Money money && cents == money.cents;
    }

    @Override
    public int hashCode() {
        return Long.hashCode(cents);
    }

    @Override
    public String toString() {
        return "%d.%02d 元".formatted(cents / 100, cents % 100);
    }
    // endregion equality
}
