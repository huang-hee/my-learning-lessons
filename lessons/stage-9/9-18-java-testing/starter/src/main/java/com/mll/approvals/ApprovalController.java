package com.mll.approvals;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 当前用户由前面的网关验证过身份，放在 X-User-Id 里。 */
@RestController
@RequestMapping("/api/approvals")
public class ApprovalController {
    // region body
    /** 用 Boolean 不用 boolean：没写这个字段时是 null，而不是悄悄变成 false。 */
    public record Decision(@NotNull(message = "要写明 approved 是 true 还是 false") Boolean approved) {}
    // endregion body

    private final ApprovalService approvals;

    public ApprovalController(ApprovalService approvals) {
        this.approvals = approvals;
    }

    @GetMapping
    public List<Approval> pending(@RequestHeader("X-User-Id") String userId) {
        return approvals.pending(userId);
    }

    // region decide
    @PostMapping("/{id}/decision")
    public Approval decide(
            @PathVariable String id,
            @RequestHeader("X-User-Id") String userId,
            @Valid @RequestBody Decision decision) {
        return approvals.decide(id, userId, Boolean.TRUE.equals(decision.approved()));
    }
    // endregion decide

    // region errors
    @ExceptionHandler
    ProblemDetail notFound(ApprovalNotFoundException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, e.getMessage());
    }

    @ExceptionHandler
    ProblemDetail conflict(ApprovalConflictException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, e.getMessage());
    }

    @ExceptionHandler
    ProblemDetail expired(ApprovalExpiredException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.GONE, e.getMessage());
    }
    // endregion errors
}
