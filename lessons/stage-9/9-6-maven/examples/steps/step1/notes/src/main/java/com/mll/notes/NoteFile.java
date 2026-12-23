package com.mll.notes;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

/** 笔记文件：每行一条，写成「标题|正文」。 */
public final class NoteFile {
    private NoteFile() {}

    public static List<Note> read(Path file) throws IOException {
        return Files.readAllLines(file).stream()
                .filter(line -> !line.isBlank())
                .map(NoteFile::parse)
                .toList();
    }

    static Note parse(String line) {
        String[] parts = line.split("\\|", 2);
        return new Note(parts[0], parts.length > 1 ? parts[1] : "");
    }
}
