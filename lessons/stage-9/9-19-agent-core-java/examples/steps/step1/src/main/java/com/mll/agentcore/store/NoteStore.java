package com.mll.agentcore.store;

import com.mll.agentcore.domain.Note;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class NoteStore {

    private final JdbcClient db;

    public NoteStore(JdbcClient db) {
        this.db = db;
    }

    // region 笔记
    public void insert(String owner, Note note) {
        db.sql("""
                INSERT INTO notes (id, owner, run_id, title, content, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """)
                .params(note.id(), owner, note.runId(), note.title(), note.content(), note.createdAt())
                .update();
    }

    public Optional<Note> find(String id, String owner) {
        return db.sql("SELECT * FROM notes WHERE id = ? AND owner = ?")
                .params(id, owner)
                .query(NoteStore::toNote)
                .optional();
    }

    /**
     * 某个调用方的笔记，按写入顺序；after 为 null 时从头开始。
     * 不按 created_at 排序：同一毫秒写入的几条分不出先后。
     */
    public List<Note> list(String owner, String after, int limit) {
        return db.sql("""
                SELECT * FROM notes
                WHERE owner = ?
                  AND position > COALESCE((SELECT position FROM notes WHERE id = ?), 0)
                ORDER BY position LIMIT ?
                """)
                .params(owner, after, limit)
                .query(NoteStore::toNote)
                .list();
    }
    // endregion 笔记

    private static Note toNote(ResultSet row, int rowNumber) throws SQLException {
        return new Note(
                row.getString("id"),
                row.getString("run_id"),
                row.getString("title"),
                row.getString("content"),
                row.getString("created_at"));
    }
}
