package com.mll.lesson;

import java.util.HashMap;
import java.util.Map;

/** 每个会话剩余的 token 额度，可以在会话之间转。 */
public final class QuotaBook {
    private static final class Account {
        private long balance;

        private Account(long balance) {
            this.balance = balance;
        }
    }

    private final Map<String, Account> accounts;

    public QuotaBook(Map<String, Long> initial) {
        Map<String, Account> created = new HashMap<>();
        initial.forEach((id, balance) -> created.put(id, new Account(balance)));
        accounts = Map.copyOf(created);
    }

    public long balance(String sessionId) {
        Account account = accounts.get(sessionId);
        synchronized (account) {
            return account.balance;
        }
    }

    /** 从 from 转 amount 到 to，额度不够时什么都不改，返回 false。 */
    public boolean transfer(String from, String to, long amount) {
        boolean fromFirst = from.compareTo(to) < 0;
        Account first = accounts.get(fromFirst ? from : to);
        Account second = accounts.get(fromFirst ? to : from);
        synchronized (first) {
            synchronized (second) {
                return move(accounts.get(from), accounts.get(to), amount);
            }
        }
    }

    private static boolean move(Account from, Account to, long amount) {
        if (from.balance < amount) return false;
        from.balance -= amount;
        to.balance += amount;
        return true;
    }
}
