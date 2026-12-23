package com.mll.runs;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 工具 save_note 的实现。 */
@Service
public class NoteService {
    static final int MAX_NOTES = 3;

    private final RunStore store;
    private final RunLog log;

    NoteService(RunStore store, RunLog log) {
        this.store = store;
        this.log = log;
    }

    // region save
    /** 存一条笔记并记下事件。一次运行最多 MAX_NOTES 条。 */
    @Transactional(rollbackFor = Exception.class)
    public void save(String runId, Note note) throws NoteLimitException {
        store.insertNote(runId, note);
        log.append(runId, "tool.completed", note.title());
        if (store.countNote(runId) > MAX_NOTES) {
            throw new NoteLimitException(runId, MAX_NOTES);
        }
    }
    // endregion save
}
