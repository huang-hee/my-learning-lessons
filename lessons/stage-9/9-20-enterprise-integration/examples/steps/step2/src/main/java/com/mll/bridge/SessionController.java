package com.mll.bridge;

import java.util.Map;
import org.springframework.security.core.Authentication;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class SessionController {
    private final CircuitBreaker breaker;

    SessionController(CircuitBreaker breaker) {
        this.breaker = breaker;
    }

    record Csrf(String headerName, String token) {}

    record Me(String name, boolean approver, Csrf csrf) {}

    /** 我是谁。写操作要带的 CSRF 令牌也在这里取。 */
    @GetMapping("/api/me")
    Me me(Authentication who, CsrfToken token) {
        Caller caller = Caller.of(who);
        return new Me(
                caller.name(),
                caller.approver(),
                new Csrf(token.getHeaderName(), token.getToken()));
    }

    // region health
    /** ok 说的是我们自己，对方停机不用重启我们；enterprise 说的是和企业系统的连接。 */
    @GetMapping("/healthz")
    Map<String, Object> health() {
        String enterprise = "ok";
        if (breaker.probing()) enterprise = "unavailable";
        if (breaker.waitingForKey()) enterprise = "key_rejected";
        return Map.of("ok", true, "enterprise", enterprise);
    }
    // endregion health
}
