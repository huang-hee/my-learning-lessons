package com.mll.bridge;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/** 申请人提交的内容。申请人是谁不在这里，以登录的身份为准。 */
public record ApprovalDraft(
        @NotBlank @Size(max = 64) @Pattern(regexp = NO_CONTROL) String ticketId,
        @NotBlank @Size(max = 200) @Pattern(regexp = NO_CONTROL) String title) {
    /** 不能有换行、NUL 这类控制字符，PostgreSQL 的 text 也存不下 NUL。 */
    private static final String NO_CONTROL = "\\P{Cntrl}*";
}
