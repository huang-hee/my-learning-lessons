package com.mll.lesson;

import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import org.springframework.stereotype.Component;

/** 笔记平时放在内存里，启动时从文件读出来，关闭时写回去。 */
@Component
public class NoteStore {
    private final Path file;
    private final List<String> notes = new ArrayList<>();
    private boolean open;

    public NoteStore(NotesSettings settings) {
        this.file = settings.file();
    }

    @PostConstruct
    public synchronized void open() throws IOException {
        if (Files.exists(file)) notes.addAll(Files.readAllLines(file));
        open = true;
    }

    @PreDestroy
    public synchronized void close() throws IOException {
        open = false;
        Files.createDirectories(file.toAbsolutePath().getParent());
        Files.write(file, notes);
    }

    public synchronized void add(String note) {
        if (!open) throw new IllegalStateException("NoteStore 没有打开：" + note);
        notes.add(note);
    }

    public synchronized List<String> search(String word) {
        return notes.stream().filter(note -> note.contains(word)).toList();
    }
}
