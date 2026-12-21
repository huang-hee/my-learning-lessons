package com.example;

import java.util.ArrayList;
import java.util.List;

public class App {
    static final class Ledger {
        final List<String> events = new ArrayList<>();
    }

    static final class Tx {
        private final Ledger ledger;
        private final List<String> pending = new ArrayList<>();

        Tx(Ledger ledger) { this.ledger = ledger; }

        void add(String event) { pending.add(event); }

        void commit() { ledger.events.addAll(pending); }
    }

    public static void main(String[] args) {
        var ledger = new Ledger();
        var tx = new Tx(ledger);
        tx.add("debit");
        tx.add("credit");
        tx.commit();
        System.out.println(ledger.events);
    }
}
