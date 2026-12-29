package com.mll.lesson;

import java.time.Clock;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** 笔记和两个工具在这里登记，它们的类上不贴注解。 */
@Configuration
public class AppConfig {
    @Bean
    public Clock clock() {
        return Clock.systemDefaultZone();
    }

    @Bean(initMethod = "open", destroyMethod = "close")
    public NoteStore noteStore(NotesSettings settings) {
        return new NoteStore(settings);
    }

    @Bean
    public Tool searchNotes(NoteStore notes) {
        return new SearchNotesTool(notes);
    }

    @Bean
    public Tool saveNote(NoteStore notes) {
        return new SaveNoteTool(notes);
    }
}
