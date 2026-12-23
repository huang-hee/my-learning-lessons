package com.mll.desk;

import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.stereotype.Repository;

/** 存取笔记，不管是谁在读写。重启就清空。 */
@Repository
public class NoteStore {
    private final Map<String, Note> notes = new ConcurrentHashMap<>();
    private final AtomicInteger last = new AtomicInteger();

    public Note insert(String owner, String text) {
        Note note = new Note("n" + last.incrementAndGet(), owner, text);
        notes.put(note.id(), note);
        return note;
    }

    public Optional<Note> find(String id) {
        return Optional.ofNullable(notes.get(id));
    }

    public List<Note> all() {
        return notes.values().stream()
                .sorted(Comparator.comparing(Note::id))
                .toList();
    }

    public void replace(Note note) {
        notes.replace(note.id(), note);
    }

    public void delete(String id) {
        notes.remove(id);
    }
}
