package com.mll.bridge;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;

/** 企业系统发来的一次回调。同一个 eventId 说的永远是同一件事。 */
public record EnterpriseEvent(
        @NotNull @Pattern(regexp = ID) String eventId,
        @NotNull @Pattern(regexp = ID) String approvalId,
        @NotNull @Pattern(regexp = ID) String externalId,
        @NotNull EnterpriseUpdate.Status status,
        @Positive int sequence) {
    private static final String ID = "[A-Za-z0-9_-]{1,64}";

    public EnterpriseUpdate update() {
        return new EnterpriseUpdate(approvalId, externalId, status, sequence);
    }
}
