package mini.app;

import mini.Component;

@Component
public class MemoryNoteStore implements NoteStore {
    @Override
    public String find(String word) {
        return "关于 " + word + " 的笔记";
    }
}
