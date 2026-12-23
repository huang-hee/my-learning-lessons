package com.mll.bridge;

import jakarta.validation.Valid;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/approvals")
public class ApprovalController {
    private final ApprovalService approvals;

    ApprovalController(ApprovalService approvals) {
        this.approvals = approvals;
    }

    // region create
    @PostMapping
    ResponseEntity<Approval> create(
            Authentication who,
            @RequestHeader("Idempotency-Key") String key,
            @Valid @RequestBody ApprovalDraft draft) {
        if (!key.matches("[A-Za-z0-9_-]{1,64}")) {
            throw ApiException.invalidFields(List.of("Idempotency-Key"));
        }
        var result = approvals.create(Caller.of(who).name(), key, draft);
        return ResponseEntity
                .status(result.fresh() ? HttpStatus.CREATED : HttpStatus.OK)
                .body(result.approval());
    }
    // endregion create

    @GetMapping
    List<Approval> list(Authentication who) {
        return approvals.list(Caller.of(who));
    }

    @GetMapping("/{id}")
    Approval read(Authentication who, @PathVariable String id) {
        return approvals.read(Caller.of(who), id);
    }

    @PostMapping("/{id}/decision")
    Approval decide(
            Authentication who,
            @PathVariable String id,
            @Valid @RequestBody Decision decision) {
        return approvals.decide(Caller.of(who), id, decision);
    }

    @GetMapping("/{id}/audit")
    List<AuditLog.Entry> audit(Authentication who, @PathVariable String id) {
        return approvals.audit(Caller.of(who), id);
    }
}
