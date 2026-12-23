package com.mll.desk;

import java.security.Principal;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** 给程序调用的接口，每次请求都带访问令牌。 */
@RestController
@RequestMapping("/api")
public class ApiController {
    private final NoteService notes;
    private final UsageService usage;

    ApiController(NoteService notes, UsageService usage) {
        this.notes = notes;
        this.usage = usage;
    }

    @GetMapping("/notes")
    List<Note> list(Principal who) {
        return notes.list(who.getName());
    }

    @PostMapping("/notes")
    @ResponseStatus(HttpStatus.CREATED)
    Note create(Principal who, @RequestBody NoteDraft draft) {
        return notes.create(who.getName(), draft.text());
    }

    @GetMapping("/notes/{id}")
    Note read(Principal who, @PathVariable String id) {
        return notes.read(who.getName(), id);
    }

    @PutMapping("/notes/{id}")
    Note change(Principal who, @PathVariable String id, @RequestBody NoteDraft draft) {
        return notes.change(who.getName(), id, draft.text());
    }

    @DeleteMapping("/notes/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void remove(Principal who, @PathVariable String id) {
        notes.remove(who.getName(), id);
    }

    @GetMapping("/admin/usage")
    Map<String, Long> usage() {
        return usage.countByOwner();
    }
}
