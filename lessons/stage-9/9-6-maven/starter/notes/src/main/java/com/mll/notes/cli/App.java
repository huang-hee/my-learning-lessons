package com.mll.notes.cli;

import com.mll.notes.HtmlExporter;
import com.mll.notes.Note;
import com.mll.notes.NoteFile;
import java.io.IOException;
import java.nio.file.Path;
import java.util.List;

/** 命令行入口：export 笔记文件，或 prompt 笔记文件 问题 */
public final class App {
    private App() {}

    public static void main(String[] args) throws IOException {
        if (args.length == 2 && args[0].equals("export")) {
            System.out.println(HtmlExporter.export(read(args[1])));
        } else if (args.length == 3 && args[0].equals("prompt")) {
            System.out.println(PromptTemplate.render(read(args[1]), args[2]));
        } else {
            System.err.println("用法：export 笔记文件，或 prompt 笔记文件 问题");
            System.exit(2);
        }
    }

    private static List<Note> read(String file) throws IOException {
        return NoteFile.read(Path.of(file));
    }
}
