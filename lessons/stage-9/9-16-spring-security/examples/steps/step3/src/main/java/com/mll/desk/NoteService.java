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

    // region ownership
    public List<Note> list(String caller) {
        return store.all().stream()
                .filter(note -> note.owner().equals(caller))
                .toList();
    }

    public Note read(String caller, String id) {
        return owned(caller, id);
    }

    public Note change(String caller, String id, String text) {
        Note note = owned(caller, id);
        Note changed = new Note(note.id(), note.owner(), text);
        store.replace(changed);
        return changed;
    }

    public void remove(String caller, String id) {
        store.delete(owned(caller, id).id());
    }

    /** 按编号查出来，再看库里记的是谁写的。不是自己的，和不存在一样。 */
    private Note owned(String caller, String id) {
        return store.find(id)
                .filter(note -> note.owner().equals(caller))
                .orElseThrow(NoteNotFoundException::new);
    }
    // endregion ownership
}
