package com.mll.runs;

import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/** 工具 save_note 的实现。 */
@Service
public class NoteService {
    static final int MAX_NOTES = 3;

    private final RunStore store;
    private final RunLog log;
    private final TransactionTemplate transaction;

    NoteService(RunStore store, RunLog log, TransactionTemplate transaction) {
        this.store = store;
        this.log = log;
        this.transaction = transaction;
    }

    /** 存一条笔记并记下事件。一次运行最多 MAX_NOTES 条。 */
    public void save(String runId, Note note) throws NoteLimitException {
        boolean saved = transaction.execute(status -> {
            if (store.countNote(runId) > MAX_NOTES) {
                status.setRollbackOnly();
                return false;
            }
            store.insertNote(runId, note);
            log.append(runId, "tool.completed", note.title());
            return true;
        });
        if (!saved) throw new NoteLimitException(runId, MAX_NOTES);
    }
}
