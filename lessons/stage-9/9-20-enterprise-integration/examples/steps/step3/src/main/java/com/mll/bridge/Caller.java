package com.mll.bridge;

import org.springframework.security.core.Authentication;

/** 已经登录的人：公司账号的编号，和他能不能审批。 */
public record Caller(String name, boolean approver) {
    static Caller of(Authentication who) {
        boolean approver = who.getAuthorities().stream()
                .anyMatch(authority -> authority.getAuthority().equals("ROLE_APPROVER"));
        return new Caller(who.getName(), approver);
    }
}
