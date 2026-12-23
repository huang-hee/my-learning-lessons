package com.mll.desk;

import java.util.List;
import org.springframework.stereotype.Service;

/** 笔记的业务。caller 是已经登录的人，由控制器从身份里取出来。 */
@Service
public class NoteService {
    private final NoteStore store;

    NoteService(NoteStore store) {
        this.store = store;
    }

    public Note create(String caller, String text) {
        return store.insert(caller, text);
    }

    public List<Note> list(String caller) {
        return store.all();
    }

    public Note read(String caller, String id) {
        return store.find(id).orElseThrow(NoteNotFoundException::new);
    }

    public Note change(String caller, String id, String text) {
        Note note = read(caller, id);
        Note changed = new Note(note.id(), note.owner(), text);
        store.replace(changed);
        return changed;
    }

    public void remove(String caller, String id) {
        store.delete(read(caller, id).id());
    }
}
