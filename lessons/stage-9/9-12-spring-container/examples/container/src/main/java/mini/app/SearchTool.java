package mini.app;

import mini.Component;

@Component
public class SearchTool {
    private final NoteStore notes;

    public SearchTool(NoteStore notes) {
        this.notes = notes;
    }

    public String run(String word) {
        return notes.find(word);
    }
}
