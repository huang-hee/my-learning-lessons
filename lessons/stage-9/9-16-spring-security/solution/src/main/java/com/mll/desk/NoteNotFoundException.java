package com.mll.desk;

/** 没有这条笔记，或者它不是你的。两种情况对外说同一句话。 */
public class NoteNotFoundException extends RuntimeException {
    public NoteNotFoundException() {
        super("笔记不存在");
    }
}
