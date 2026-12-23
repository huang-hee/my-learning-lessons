package com.mll.agentcore.web;

import com.mll.agentcore.domain.Note;
import com.mll.agentcore.domain.Numbers;
import com.mll.agentcore.service.ApiException;
import com.mll.agentcore.store.NoteStore;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/v1/notes")
public class NoteController {

    record NoteBody(Note note) {}

    record NotePage(List<Note> notes, String nextAfter) {}

    private final NoteStore notes;

    public NoteController(NoteStore notes) {
        this.notes = notes;
    }

    // region 笔记接口
    @GetMapping("/{noteId}")
    NoteBody get(@AuthenticationPrincipal String owner, @PathVariable String noteId) {
        return new NoteBody(
                notes.find(noteId, owner).orElseThrow(() -> ApiException.notFound("笔记")));
    }

    @GetMapping
    NotePage list(
            @AuthenticationPrincipal String owner,
            @RequestParam(required = false) String limit,
            @RequestParam(required = false) String after) {
        // 按字符串收下、自己检查：声明成 int 的话 +5 会被接受；写 defaultValue 的话「limit=」会当成没传
        int size = (int) Numbers.parse(limit == null ? "50" : limit, 1, 100)
                .orElseThrow(() -> ApiException.invalidRequest(List.of("limit")));
        if (after != null && notes.find(after, owner).isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_cursor", "after 不是一条笔记的 id");
        }
        // 多取一条，用来判断后面还有没有
        List<Note> found = notes.list(owner, after, size + 1);
        if (found.size() <= size) {
            return new NotePage(found, null);
        }
        List<Note> page = found.subList(0, size);
        return new NotePage(page, page.getLast().id());
    }
    // endregion 笔记接口
}
