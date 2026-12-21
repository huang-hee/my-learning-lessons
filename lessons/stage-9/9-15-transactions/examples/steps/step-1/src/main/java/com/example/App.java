package com.example;

import java.util.ArrayList;
import java.util.List;

public class App {
    enum Propagation { REQUIRED, REQUIRES_NEW }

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

    static final class TransactionManager {
        private final Ledger ledger;
        private static final ThreadLocal<List<String>> CURRENT = new ThreadLocal<>();

        TransactionManager(Ledger ledger) { this.ledger = ledger; }

        void execute(Propagation propagation, Runnable work) {
            var pending = new ArrayList<String>();
            try {
                CURRENT.set(pending);
                work.run();
                ledger.events.addAll(pending);
            } catch (RuntimeException error) {
                ledger.events.addAll(pending);
                throw error;
            } finally {
                CURRENT.remove();
            }
        }
    }

    interface Service {
        void transfer(boolean fail);
        void outerWithRequiredTransfer(boolean fail);
        void outerWithIndependentAudit(boolean auditFails, boolean outerFails, boolean throughProxy);
    }

    static final class ServiceImpl implements Service {
        private final TransactionManager transactions;

        ServiceImpl(TransactionManager transactions) { this.transactions = transactions; }

        @Override
        public void transfer(boolean fail) {
            add("debit");
            if (fail) throw new IllegalStateException("transfer failed");
            add("credit");
        }

        @Override
        public void outerWithRequiredTransfer(boolean fail) { }

        @Override
        public void outerWithIndependentAudit(boolean auditFails, boolean outerFails, boolean throughProxy) { }

        private void add(String event) {
            var pending = TransactionManager.CURRENT.get();
            if (pending == null) throw new IllegalStateException("no transaction");
            pending.add(event);
        }
    }

    static final class TransactionalProxy implements Service {
        private final TransactionManager transactions;
        private final ServiceImpl target;

        TransactionalProxy(TransactionManager transactions, ServiceImpl target) {
            this.transactions = transactions;
            this.target = target;
        }

        @Override
        public void transfer(boolean fail) {
            transactions.execute(Propagation.REQUIRED, () -> target.transfer(fail));
        }

        @Override
        public void outerWithRequiredTransfer(boolean fail) {
            transactions.execute(Propagation.REQUIRED, () -> target.outerWithRequiredTransfer(fail));
        }

        @Override
        public void outerWithIndependentAudit(boolean auditFails, boolean outerFails, boolean throughProxy) {
            transactions.execute(
                    Propagation.REQUIRED,
                    () -> target.outerWithIndependentAudit(auditFails, outerFails, throughProxy));
        }
    }

    static TransactionalProxy service(Ledger ledger) {
        var transactions = new TransactionManager(ledger);
        var target = new ServiceImpl(transactions);
        return new TransactionalProxy(transactions, target);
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
