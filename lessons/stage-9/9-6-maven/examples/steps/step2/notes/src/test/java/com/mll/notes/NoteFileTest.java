package com.mll.notes;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

class NoteFileTest {
    @Test
    void bodyCanContainBars() {
        assertEquals(new Note("住宿", "每晚 600 元 | 其他 400 元"), NoteFile.parse("住宿|每晚 600 元 | 其他 400 元"));
    }
}
