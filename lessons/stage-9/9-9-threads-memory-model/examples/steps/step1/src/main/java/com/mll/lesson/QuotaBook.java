package com.mll.lesson;

import java.util.HashMap;
import java.util.Map;

/** 每个会话剩余的 token 额度，可以在会话之间转。 */
public final class QuotaBook {
    private final Map<String, Long> balances;

    public QuotaBook(Map<String, Long> initial) {
        balances = new HashMap<>(initial);
    }

    public long balance(String sessionId) {
        return balances.get(sessionId);
    }

    /** 从 from 转 amount 到 to，额度不够时什么都不改，返回 false。 */
    public boolean transfer(String from, String to, long amount) {
        if (balances.get(from) < amount) return false;
        balances.put(from, balances.get(from) - amount);
        balances.put(to, balances.get(to) + amount);
        return true;
    }
}
