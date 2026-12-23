package com.mll.lesson;

import java.io.IOException;
import java.io.Reader;

/** 会话文件从哪里来：磁盘、对象存储，判题时换成会出错的假实现。 */
public interface SessionSource {
    /** 找不到时抛出 NoSuchFileException 或 FileNotFoundException，其他失败抛出别的 IOException。 */
    Reader open(String id) throws IOException;
}
