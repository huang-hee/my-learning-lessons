package com.example;

import java.util.ArrayList;
import java.util.List;

public class App {
    enum Propagation { REQUIRED, REQUIRES_NEW }

    static final class Ledger {
        final List<String> events = new ArrayList<>();
    }

    static final class TransactionManager {
        final Ledger ledger;

        TransactionManager(Ledger ledger) { this.ledger = ledger; }

        void execute(Propagation propagation, Runnable work) {
            work.run();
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
            transactions.execute(Propagation.REQUIRED, () -> {
                transactions.ledger.events.add("debit");
                if (fail) throw new IllegalStateException("transfer failed");
                transactions.ledger.events.add("credit");
            });
        }

        @Override
        public void outerWithRequiredTransfer(boolean fail) {
            transactions.ledger.events.add("order");
            transfer(fail);
        }

        @Override
        public void outerWithIndependentAudit(boolean auditFails, boolean outerFails, boolean throughProxy) {
            transactions.ledger.events.add("order");
        }
    }

    static final class TransactionalProxy implements Service {
        private final ServiceImpl target;

        TransactionalProxy(TransactionManager transactions, ServiceImpl target) { this.target = target; }

        @Override public void transfer(boolean fail) { target.transfer(fail); }

        @Override public void outerWithRequiredTransfer(boolean fail) { target.outerWithRequiredTransfer(fail); }

        @Override public void outerWithIndependentAudit(boolean a, boolean o, boolean p) {
            target.outerWithIndependentAudit(a, o, p);
        }
    }

    static TransactionalProxy service(Ledger ledger) {
        var transactions = new TransactionManager(ledger);
        return new TransactionalProxy(transactions, new ServiceImpl(transactions));
    }

    public static void main(String[] args) {
        System.out.println("tx");
    }
}
