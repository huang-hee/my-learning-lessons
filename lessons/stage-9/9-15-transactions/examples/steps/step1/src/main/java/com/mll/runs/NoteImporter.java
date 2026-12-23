package com.mll.runs;

import java.util.ArrayList;
import java.util.List;
import org.springframework.dao.DataAccessException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 批量导入笔记。 */
@Service
public class NoteImporter {
    private final NoteService notes;

    NoteImporter(NoteService notes) {
        this.notes = notes;
    }

    /** 逐条保存。存不进去的跳过，不影响其余的。 */
    @Transactional
    public ImportResult importAll(String runId, List<Note> items) {
        int saved = 0;
        List<String> skipped = new ArrayList<>();
        for (Note note : items) {
            try {
                notes.save(runId, note);
                saved++;
            } catch (NoteLimitException | DataAccessException e) {
                skipped.add(note.title());
            }
        }
        return new ImportResult(saved, skipped);
    }
}
