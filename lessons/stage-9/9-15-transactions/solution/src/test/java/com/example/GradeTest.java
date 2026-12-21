package com.example;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import org.junit.jupiter.api.Test;

class GradeTest {
    private App.TransactionalProxy service(App.Ledger ledger) {
        return App.service(ledger);
    }

    @Test
    void requiredSuccessCommitsDebitAndCredit() {
        var ledger = new App.Ledger();
        service(ledger).transfer(false);
        assertEquals(java.util.List.of("debit", "credit"), ledger.events);
    }

    @Test
    void requiredFailureRollsBackAllPendingWrites() {
        var ledger = new App.Ledger();
        assertThrows(IllegalStateException.class, () -> service(ledger).transfer(true));
        assertEquals(java.util.List.of(), ledger.events);
    }

    @Test
    void requiredExternalCallJoinsOuterTransaction() {
        var ledger = new App.Ledger();
        assertThrows(IllegalStateException.class, () -> service(ledger).outerWithRequiredTransfer(true));
        assertEquals(java.util.List.of(), ledger.events);
    }

    @Test
    void requiresNewFailureDoesNotPoisonOuterTransaction() {
        var ledger = new App.Ledger();
        service(ledger).outerWithIndependentAudit(true, false, true);
        assertEquals(java.util.List.of("order", "audit-error"), ledger.events);
    }

    @Test
    void requiresNewSuccessCommitsEvenWhenOuterRollsBack() {
        var ledger = new App.Ledger();
        assertThrows(IllegalStateException.class,
                () -> service(ledger).outerWithIndependentAudit(false, true, true));
        assertEquals(java.util.List.of("audit"), ledger.events);
    }

    @Test
    void selfInvocationBypassesRequiresNewBoundaryOnInnerFailure() {
        var ledger = new App.Ledger();
        assertThrows(IllegalStateException.class,
                () -> service(ledger).outerWithIndependentAudit(true, true, false));
        assertEquals(java.util.List.of(), ledger.events);
    }

    @Test
    void selfInvocationSharesOuterBoundaryOnOuterFailure() {
        var ledger = new App.Ledger();
        assertThrows(IllegalStateException.class,
                () -> service(ledger).outerWithIndependentAudit(false, true, false));
        assertEquals(java.util.List.of(), ledger.events);
    }

    @Test
    void failedTransactionCanBeRetriedWithFreshContext() {
        var ledger = new App.Ledger();
        assertThrows(IllegalStateException.class, () -> service(ledger).transfer(true));
        service(ledger).transfer(false);
        assertEquals(java.util.List.of("debit", "credit"), ledger.events);
    }
}
