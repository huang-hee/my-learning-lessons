package com.mll.bridge;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/** 批准人的决定，词汇和企业系统一样用大写。 */
public record Decision(
        @NotNull Verdict decision,
        @Size(max = 200) @Pattern(regexp = "\\P{Cntrl}*") String reason) {
    public enum Verdict { APPROVED, REJECTED }

    Approval.Status status() {
        return decision == Verdict.APPROVED ? Approval.Status.APPROVED : Approval.Status.REJECTED;
    }
}
