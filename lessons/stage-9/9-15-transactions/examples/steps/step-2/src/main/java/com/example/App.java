package com.example;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;

public class App {
    enum Propagation { REQUIRED, REQUIRES_NEW }

    static final class Ledger {
        final List<String> events = new ArrayList<>();
    }

    static final class TransactionManager {
        private final Ledger ledger;
        private final Deque<Context> stack = new ArrayDeque<>();

        TransactionManager(Ledger ledger) { this.ledger = ledger; }

        Context current() { return stack.peek(); }

        void execute(Propagation propagation, Runnable work) {
            Context current = stack.peek();
            boolean joins = propagation == Propagation.REQUIRED && current != null;
            if (joins) {
                try {
                    work.run();
                } catch (RuntimeException error) {
                    current.rollbackOnly = true;
                    throw error;
                }
                return;
            }

            Context context = new Context();
            stack.push(context);
            try {
                work.run();
                stack.pop();
                if (!context.rollbackOnly) {
                    ledger.events.addAll(context.pending);
                }
            } catch (RuntimeException error) {
                stack.pop();
                throw error;
            }
        }

        private static final class Context {
            final List<String> pending = new ArrayList<>();
            boolean rollbackOnly;
        }
    }

    interface Service {
        void transfer(boolean fail);
        void outerWithRequiredTransfer(boolean fail);
        void outerWithIndependentAudit(boolean auditFails, boolean outerFails, boolean throughProxy);
    }

    static final class ServiceImpl implements Service {
        private final TransactionManager transactions;
        private Service gateway;

        ServiceImpl(TransactionManager transactions) { this.transactions = transactions; }

        void setGateway(Service gateway) { this.gateway = gateway; }

        @Override
        public void transfer(boolean fail) {
            add("debit");
            if (fail) throw new IllegalStateException("transfer failed");
            add("credit");
        }

        @Override
        public void outerWithRequiredTransfer(boolean fail) {
            add("order");
            gateway.transfer(fail);
        }

        @Override
        public void outerWithIndependentAudit(boolean auditFails, boolean outerFails, boolean throughProxy) {
            add("order");
            try {
                if (throughProxy) {
                    ((TransactionalProxy) gateway).auditNew(auditFails);
                } else {
                    auditNewBody(auditFails);
                }
            } catch (RuntimeException ignored) {
                add("audit-error");
            }
            if (outerFails) throw new IllegalStateException("outer failed");
        }

        void auditNewBody(boolean fail) {
            add("audit");
            if (fail) throw new IllegalStateException("audit failed");
        }

        private void add(String event) {
            if (transactions.current() == null) throw new IllegalStateException("no transaction");
            transactions.current().pending.add(event);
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
            transactions.execute(Propagation.REQUIRED,
                    () -> target.outerWithIndependentAudit(auditFails, outerFails, throughProxy));
        }

        void auditNew(boolean fail) {
            transactions.execute(Propagation.REQUIRES_NEW, () -> target.auditNewBody(fail));
        }
    }

    static TransactionalProxy service(Ledger ledger) {
        TransactionManager transactions = new TransactionManager(ledger);
        ServiceImpl target = new ServiceImpl(transactions);
        TransactionalProxy proxy = new TransactionalProxy(transactions, target);
        target.setGateway(proxy);
        return proxy;
    }

    public static void main(String[] args) {
        Ledger ledger = new Ledger();
        service(ledger).transfer(false);
        System.out.println(ledger.events);
    }
}
