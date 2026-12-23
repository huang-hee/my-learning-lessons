package com.mll.lesson;

import org.springframework.stereotype.Component;

@Component
public class SaveNoteTool implements Tool {
    private final NoteStore notes;

    public SaveNoteTool(NoteStore notes) {
        this.notes = notes;
    }

    @Override
    public String name() {
        return "save_note";
    }

    @Override
    public String run(String input) {
        notes.add(input);
        return "已保存";
    }
}
