package com.mll.lesson;

import java.util.List;
import org.springframework.stereotype.Component;

@Component
public class SearchNotesTool implements Tool {
    private final NoteStore notes;

    public SearchNotesTool(NoteStore notes) {
        this.notes = notes;
    }

    @Override
    public String name() {
        return "search_notes";
    }

    @Override
    public String run(String input) {
        List<String> found = notes.search(input);
        return found.isEmpty() ? "没有找到" : String.join("；", found);
    }
}
