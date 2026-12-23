package com.mll.desk;

import java.security.Principal;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** 给浏览器用的页面和接口，用公司账号登录，靠会话 Cookie 认人。 */
@RestController
public class DeskController {
    /** 登录的人，和他的角色。 */
    record Me(String name, List<String> roles) {}

    private final NoteService notes;
    private final UsageService usage;

    DeskController(NoteService notes, UsageService usage) {
        this.notes = notes;
        this.usage = usage;
    }

    /** 首页，谁都能看。 */
    @GetMapping(path = "/", produces = MediaType.TEXT_HTML_VALUE + ";charset=UTF-8")
    String home() {
        return """
                <!doctype html>
                <meta charset="utf-8">
                <title>工单台</title>
                <h1>工单台</h1>
                <p><a href="/me">用公司账号登录</a>，看看我是谁</p>
                <p><a href="/desk/notes">我的笔记</a></p>
                <p><a href="/desk/usage">每个人的用量</a>（管理员）</p>
                """;
    }

    @GetMapping("/me")
    Me me(Authentication who) {
        List<String> roles = who.getAuthorities().stream()
                .map(GrantedAuthority::getAuthority)
                .filter(authority -> authority.startsWith("ROLE_"))
                .sorted()
                .toList();
        return new Me(who.getName(), roles);
    }

    /** 页面里的脚本先取到它，提交时放进请求头。 */
    @GetMapping("/desk/csrf")
    Map<String, String> csrf(CsrfToken token) {
        return Map.of("headerName", token.getHeaderName(), "token", token.getToken());
    }

    @GetMapping("/desk/notes")
    List<Note> list(Principal who) {
        return notes.list(who.getName());
    }

    @PostMapping("/desk/notes")
    @ResponseStatus(HttpStatus.CREATED)
    Note create(Principal who, @RequestBody NoteDraft draft) {
        return notes.create(who.getName(), draft.text());
    }

    @GetMapping("/desk/usage")
    Map<String, Long> usage() {
        return usage.countByOwner();
    }
}
