package com.mll.lesson;

import java.nio.file.Path;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** 对应配置项 notes.file：笔记存在哪个文件里。 */
@ConfigurationProperties("notes")
public record NotesSettings(Path file) {}
